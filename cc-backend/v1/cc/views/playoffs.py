"""Admin management of playoff brackets (shown on the league page)."""

import logging

from django.db import transaction
from django.db.models import F
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from ..middleware import firebase_auth_required
from ..divisions import division_matches
from ..models import Division, Match, PlayoffBracket, PlayoffSlot, Season, Team
from ..playoffs import (
    clean_round_sizes,
    round_name,
    serialize_bracket,
    serialize_match,
    slot_fits,
)
from .groups import _division_and_season, _error, _parse_uuid

logger = logging.getLogger(__name__)

# Bigger than any round number, for moving slots between rounds
ROUND_SHIFT_SPACE = 1000

# Most recent matches offered when picking one for a slot
CANDIDATE_MATCH_LIMIT = 500


def _get(model, value):
    """The model row with this ID, or None for a missing or malformed ID."""
    row_id = _parse_uuid(value)
    return model.objects.filter(id=row_id).first() if row_id else None


def _clean_name(value, division, season, exclude=None):
    """Returns (name, error_response)."""
    if not isinstance(value, str) or not value.strip():
        return None, _error("name is required")
    name = value.strip()
    if len(name) > 100:
        return None, _error("name must be 100 characters or fewer")
    taken = PlayoffBracket.objects.filter(
        division=division, season=season, name__iexact=name
    )
    if exclude is not None:
        taken = taken.exclude(id=exclude.id)
    if taken.exists():
        return None, _error(f'This season already has a bracket named "{name}"')
    return name, None


def _locked_bracket(bracket_id):
    """
    The bracket, locked until the request's transaction ends, so two edits at
    once (say a reshape and a slot change, or a retried reshape) run one after
    the other and the second sees the first's result.
    """
    return (
        PlayoffBracket.objects.select_for_update(of=("self",))
        .filter(id=bracket_id)
        .select_related("division", "season")
        .first()
    )


def _clean_sizes(value):
    """Returns (round_sizes, error_response)."""
    sizes, message = clean_round_sizes(value)
    return sizes, (_error(message) if message else None)


@api_view(["GET"])
@firebase_auth_required(min_role="admin")
def list_playoff_brackets(request):
    """
    A division season's brackets, oldest first.

    Query Parameters:
    - division_id: Division ID (required)
    - season_id: Season ID (required)
    """
    division, season, error = _division_and_season(request.query_params)
    if error:
        return error
    brackets = PlayoffBracket.objects.filter(division=division, season=season)
    return Response({"brackets": [serialize_bracket(b) for b in brackets]})


@api_view(["POST"])
@firebase_auth_required(min_role="admin")
def create_playoff_bracket(request):
    """
    Add a bracket to a division season.

    Expected request format:
    {
        "division_id": "uuid",
        "season_id": "uuid",
        "name": "Upper Bracket", // Unique in the division season
        "round_sizes": [5, 2, 1] // Match slots per round, first to last
    }
    """
    data = request.data
    division, season, error = _division_and_season(data)
    if error:
        return error
    name, error = _clean_name(data.get("name"), division, season)
    if error:
        return error
    sizes, error = _clean_sizes(data.get("round_sizes"))
    if error:
        return error
    bracket = PlayoffBracket.objects.create(
        division=division, season=season, name=name, round_sizes=sizes
    )
    logger.info(f"Created {bracket} with rounds {sizes}")
    return Response(
        {"bracket": serialize_bracket(bracket)}, status=status.HTTP_201_CREATED
    )


@api_view(["PATCH"])
@firebase_auth_required(min_role="admin")
@transaction.atomic
def update_playoff_bracket(request, bracket_id):
    """
    Rename or reshape a bracket; fields left out are unchanged.

    Rounds line up from the end: the final stays the final. Adding rounds
    adds them at the start, and removing rounds removes the first ones, so
    each filled slot moves with its round. Slots that no longer fit (in a
    removed round, or past their round's new size) are removed.

    Expected request format:
    {
        "name": "Lower Bracket",
        "round_sizes": [4, 2, 1]
    }
    """
    bracket = _locked_bracket(bracket_id)
    if not bracket:
        return _error(f"Bracket with ID {bracket_id} not found", status.HTTP_404_NOT_FOUND)
    data = request.data
    if "name" in data:
        name, error = _clean_name(
            data.get("name"), bracket.division, bracket.season, exclude=bracket
        )
        if error:
            return error
        bracket.name = name
    sizes = bracket.round_sizes
    if "round_sizes" in data:
        sizes, error = _clean_sizes(data.get("round_sizes"))
        if error:
            return error

    removed = 0
    with transaction.atomic():
        if sizes != bracket.round_sizes:
            shift = len(sizes) - len(bracket.round_sizes)
            stale = [
                slot.id
                for slot in bracket.slots.all()
                if not slot_fits(sizes, slot.round + shift, slot.position)
            ]
            removed, _ = PlayoffSlot.objects.filter(id__in=stale).delete()
            if shift:
                # Two steps, so no slot briefly takes another's (round,
                # position) and trips the unique constraint
                slots = PlayoffSlot.objects.filter(bracket=bracket)
                slots.update(round=F("round") + ROUND_SHIFT_SPACE)
                slots.update(round=F("round") - ROUND_SHIFT_SPACE + shift)
            bracket.round_sizes = sizes
        bracket.save()

    logger.info(f"Updated {bracket} ({removed} slots removed)")
    return Response({"bracket": serialize_bracket(bracket), "slots_removed": removed})


@api_view(["DELETE"])
@firebase_auth_required(min_role="admin")
def delete_playoff_bracket(request, bracket_id):
    """Delete a bracket and its slots. The matches themselves are kept."""
    bracket = PlayoffBracket.objects.filter(id=bracket_id).select_related(
        "division", "season"
    ).first()
    if not bracket:
        return _error(f"Bracket with ID {bracket_id} not found", status.HTTP_404_NOT_FOUND)
    name = str(bracket)
    bracket.delete()
    logger.info(f"Deleted {name}")
    return Response({"message": f"Deleted {name}"})


@api_view(["PUT"])
@firebase_auth_required(min_role="admin")
@transaction.atomic
def set_playoff_slot(request, bracket_id):
    """
    Fill or clear one slot of a bracket.

    Expected request format:
    {
        "round": 1,             // 1 is the first round
        "position": 2,          // 1 is the top of the round
        "match_id": "uuid",     // An existing match for the slot, or
        "bye_team_id": "uuid"   // a team that advances without one
    }

    Give one of match_id and bye_team_id; neither clears the slot. Setting a
    match on a bye replaces the bye.
    """
    bracket = _locked_bracket(bracket_id)
    if not bracket:
        return _error(f"Bracket with ID {bracket_id} not found", status.HTTP_404_NOT_FOUND)

    data = request.data
    round_number, position = data.get("round"), data.get("position")
    sizes = bracket.round_sizes
    if not slot_fits(sizes, round_number, position):
        return _error("round and position must be a slot in this bracket")

    match_id, bye_team_id = data.get("match_id"), data.get("bye_team_id")
    if match_id and bye_team_id:
        return _error("Give match_id or bye_team_id, not both")

    match = bye_team = None
    if match_id:
        match = _get(Match, match_id)
        if not match:
            return _error("Match not found")
        taken = (
            bracket.slots.filter(match=match)
            .exclude(round=round_number, position=position)
            .first()
        )
        if taken:
            return _error(
                f"That match is already in {round_name(sizes, taken.round)} "
                f"#{taken.position}"
            )
    elif bye_team_id:
        bye_team = _get(Team, bye_team_id)
        if not bye_team:
            return _error("Team not found")

    with transaction.atomic():
        if match is None and bye_team is None:
            bracket.slots.filter(round=round_number, position=position).delete()
        else:
            PlayoffSlot.objects.update_or_create(
                bracket=bracket,
                round=round_number,
                position=position,
                defaults={"match": match, "bye_team": bye_team},
            )

    logger.info(f"Set {bracket} R{round_number} #{position}")
    return Response({"bracket": serialize_bracket(bracket)})


@api_view(["GET"])
@firebase_auth_required(min_role="admin")
def list_playoff_candidate_matches(request):
    """
    Matches that can fill a bracket slot: a season's matches, newest first
    (at most CANDIDATE_MATCH_LIMIT). Usually a division's, from its
    competitions and events; without division_id, every match that season.

    Query Parameters:
    - season_id: Season ID (required)
    - division_id: Only matches in this division's competitions and events
      (optional)
    """
    season = _get(Season, request.query_params.get("season_id"))
    if not season:
        return _error("Valid season_id of an existing season is required")

    matches = Match.objects.filter(season=season)
    division_param = request.query_params.get("division_id")
    if division_param:
        division = _get(Division, division_param)
        if not division:
            return _error("Division not found", status.HTTP_404_NOT_FOUND)
        matches = division_matches(division, season)

    matches = matches.select_related("team1", "team2", "competition").order_by("-date")[
        :CANDIDATE_MATCH_LIMIT
    ]
    return Response({"matches": [serialize_match(match) for match in matches]})
