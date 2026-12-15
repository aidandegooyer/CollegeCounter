"""Admin management of the groups in a league division's season."""

import logging
import uuid

from django.db import transaction
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from ..middleware import firebase_auth_required
from ..divisions import division_team_ids
from ..models import Division, Group, Season, Team

logger = logging.getLogger(__name__)

TIEBREAKERS = {value for value, _ in Group.TIEBREAKER_CHOICES}


def _error(message, code=status.HTTP_400_BAD_REQUEST):
    return Response({"error": message}, status=code)


def _parse_uuid(value):
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError, AttributeError):
        return None


def _serialize_group(group):
    return {
        "id": str(group.id),
        "name": group.name,
        "division_id": str(group.division_id),
        "season_id": str(group.season_id),
        "tiebreaker": group.tiebreaker,
        "teams": [
            {"id": str(team.id), "name": team.name, "picture": team.picture}
            for team in sorted(group.teams.all(), key=lambda t: t.name.lower())
        ],
    }


def _division_and_season(params):
    """
    Look up the division and season named by division_id/season_id in
    `params`. Returns (division, season, error_response).
    """
    division_id = _parse_uuid(params.get("division_id"))
    season_id = _parse_uuid(params.get("season_id"))
    if not division_id or not season_id:
        return None, None, _error("Valid division_id and season_id are required")
    division = Division.objects.filter(id=division_id).first()
    if not division:
        return None, None, _error("Division not found", status.HTTP_404_NOT_FOUND)
    season = Season.objects.filter(id=season_id).first()
    if not season:
        return None, None, _error("Season not found", status.HTTP_404_NOT_FOUND)
    return division, season, None


def _validate_teams(team_ids, division, season, exclude_group=None):
    """
    Resolve team_ids to teams, checking none of them already belongs to another
    group of this division and season. Returns (teams, error_response).
    """
    if not isinstance(team_ids, list):
        return None, _error("team_ids must be a list")
    parsed = [_parse_uuid(team_id) for team_id in team_ids]
    if any(team_id is None for team_id in parsed):
        return None, _error("team_ids contains an invalid ID")
    parsed = list(dict.fromkeys(parsed))

    teams = list(Team.objects.filter(id__in=parsed))
    if len(teams) != len(parsed):
        found = {team.id for team in teams}
        missing = [str(team_id) for team_id in parsed if team_id not in found]
        return None, _error(f"Teams not found: {', '.join(missing)}")

    taken = Group.teams.through.objects.filter(
        team_id__in=parsed,
        group__division=division,
        group__season=season,
    ).select_related("team", "group")
    if exclude_group is not None:
        taken = taken.exclude(group=exclude_group)
    conflicts = [f"{row.team.name} ({row.group.name})" for row in taken]
    if conflicts:
        return None, _error(
            f"Teams already in another group: {', '.join(sorted(conflicts))}"
        )
    return teams, None


def _validate_name(name, division, season, exclude_group=None):
    """Returns (clean_name, error_response)."""
    if not isinstance(name, str) or not name.strip():
        return None, _error("name is required")
    name = name.strip()
    if len(name) > 100:
        return None, _error("name must be 100 characters or fewer")
    duplicates = Group.objects.filter(
        division=division, season=season, name__iexact=name
    )
    if exclude_group is not None:
        duplicates = duplicates.exclude(id=exclude_group.id)
    if duplicates.exists():
        return None, _error(f'A group named "{name}" already exists')
    return name, None


@api_view(["GET"])
@firebase_auth_required(min_role="admin")
def list_groups(request):
    """
    List the groups of a division's season.

    Query Parameters:
    - division_id: Division ID (required)
    - season_id: Season ID (required)
    """
    division, season, error = _division_and_season(request.query_params)
    if error:
        return error
    groups = Group.objects.filter(division=division, season=season).prefetch_related(
        "teams"
    )
    return Response({"groups": [_serialize_group(group) for group in groups]})


@api_view(["GET"])
@firebase_auth_required(min_role="admin")
def list_group_candidate_teams(request):
    """
    Teams that can be put in a group of a division's season: those with a
    participant entry in any of the division's competitions, or a match in
    its competitions or events, that season. Teams already in a group carry its group_id and group_name;
    others have null.

    Query Parameters:
    - division_id: Division ID (required)
    - season_id: Season ID (required)
    """
    division, season, error = _division_and_season(request.query_params)
    if error:
        return error

    team_ids = division_team_ids(division, season)

    # Grouped teams always show, even if their matches have since moved away
    grouped = {
        row.team_id: row.group
        for row in Group.teams.through.objects.filter(
            group__division=division, group__season=season
        ).select_related("group")
    }
    team_ids.update(grouped)

    teams = Team.objects.filter(id__in=team_ids).order_by("name")
    return Response(
        {
            "teams": [
                {
                    "id": str(team.id),
                    "name": team.name,
                    "picture": team.picture,
                    "school_name": team.school_name,
                    "group_id": str(grouped[team.id].id) if team.id in grouped else None,
                    "group_name": grouped[team.id].name if team.id in grouped else None,
                }
                for team in teams
            ]
        }
    )


@api_view(["POST"])
@firebase_auth_required(min_role="admin")
def create_group(request):
    """
    Create a group.

    Expected request format:
    {
        "name": "Group A",
        "division_id": "uuid",
        "season_id": "uuid",
        "team_ids": ["uuid", ...],              // Optional
        "tiebreaker": "overall_record" | "necc" // Optional, default overall_record
    }
    """
    data = request.data
    division, season, error = _division_and_season(data)
    if error:
        return error
    name, error = _validate_name(data.get("name"), division, season)
    if error:
        return error
    tiebreaker = data.get("tiebreaker") or "overall_record"
    if tiebreaker not in TIEBREAKERS:
        return _error(f"tiebreaker must be one of: {', '.join(sorted(TIEBREAKERS))}")

    with transaction.atomic():
        teams, error = _validate_teams(data.get("team_ids", []), division, season)
        if error:
            return error
        group = Group.objects.create(
            name=name, division=division, season=season, tiebreaker=tiebreaker
        )
        group.teams.set(teams)

    logger.info(f"Created group {group} with {len(teams)} teams")
    return Response(
        {"group": _serialize_group(group)}, status=status.HTTP_201_CREATED
    )


@api_view(["PATCH"])
@firebase_auth_required(min_role="admin")
def update_group(request, group_id):
    """
    Update a group's name, teams or tiebreaker. Fields left out are unchanged;
    team_ids replaces the whole team list.
    """
    group = Group.objects.filter(id=group_id).select_related("division", "season").first()
    if not group:
        return _error(f"Group with ID {group_id} not found", status.HTTP_404_NOT_FOUND)
    data = request.data

    with transaction.atomic():
        if "name" in data:
            name, error = _validate_name(
                data.get("name"), group.division, group.season, exclude_group=group
            )
            if error:
                return error
            group.name = name
        if "tiebreaker" in data:
            if data.get("tiebreaker") not in TIEBREAKERS:
                return _error(
                    f"tiebreaker must be one of: {', '.join(sorted(TIEBREAKERS))}"
                )
            group.tiebreaker = data["tiebreaker"]
        teams = None
        if "team_ids" in data:
            teams, error = _validate_teams(
                data.get("team_ids"), group.division, group.season, exclude_group=group
            )
            if error:
                return error
        group.save()
        if teams is not None:
            group.teams.set(teams)

    logger.info(f"Updated group {group}")
    return Response({"group": _serialize_group(group)})


@api_view(["DELETE"])
@firebase_auth_required(min_role="admin")
def delete_group(request, group_id):
    """Delete a group. Its teams become free to join another group."""
    group = Group.objects.filter(id=group_id).select_related("division", "season").first()
    if not group:
        return _error(f"Group with ID {group_id} not found", status.HTTP_404_NOT_FOUND)
    name = str(group)
    group.delete()
    logger.info(f"Deleted group {name}")
    return Response({"message": f"Deleted group {name}"})
