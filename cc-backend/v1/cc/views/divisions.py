"""Admin management of league divisions and the competitions and events in each."""

import logging

from django.db import transaction
from django.db.models import Max
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from ..divisions import division_seasons
from ..middleware import firebase_auth_required
from ..models import Competition, Division, Event, League, Season
from .groups import _error, _parse_uuid

logger = logging.getLogger(__name__)


def serialize_divisions(divisions):
    divisions = list(divisions.prefetch_related("competitions", "events"))
    seasons_by_division = division_seasons(divisions)
    season_names = dict(Season.objects.values_list("id", "name"))
    season_starts = dict(Season.objects.values_list("id", "start_date"))

    def seasons(ids):
        return [
            {"id": str(season_id), "name": season_names[season_id]}
            for season_id in sorted(
                (i for i in ids if i in season_names),
                key=lambda i: season_starts[i],
                reverse=True,
            )
        ]

    return [
        {
            "id": str(division.id),
            "league": division.league_id,
            "name": division.name,
            "order": division.order,
            "playoff_spots": division.playoff_spots,
            "competitions": [
                {"id": str(c.id), "name": c.name}
                for c in sorted(division.competitions.all(), key=lambda c: c.name.lower())
            ],
            "events": [
                {
                    "id": str(e.id),
                    "name": e.name,
                    "start_date": e.start_date.isoformat(),
                }
                for e in sorted(division.events.all(), key=lambda e: e.start_date)
            ],
            # Newest first
            "seasons": seasons(seasons_by_division.get(division.id, ())),
        }
        for division in divisions
    ]


def _clean_fields(data, league, division=None):
    """
    Validate the editable fields present in data. Returns (fields, error):
    fields holds name, playoff_spots, competitions and events (lists) for
    those given.
    """
    fields = {}
    if division is None or "name" in data:
        name = data.get("name")
        if not isinstance(name, str) or not name.strip():
            return None, _error("name is required")
        name = name.strip()
        if len(name) > 100:
            return None, _error("name must be 100 characters or fewer")
        duplicates = Division.objects.filter(league=league, name__iexact=name)
        if division is not None:
            duplicates = duplicates.exclude(id=division.id)
        if duplicates.exists():
            return None, _error(f'This league already has a division named "{name}"')
        fields["name"] = name

    if "playoff_spots" in data:
        spots = data.get("playoff_spots")
        # bool is an int subclass; reject it so true doesn't mean 1
        if spots is not None and (
            isinstance(spots, bool) or not isinstance(spots, int) or not 1 <= spots <= 100
        ):
            return None, _error("playoff_spots must be a whole number from 1 to 100, or null")
        fields["playoff_spots"] = spots

    for key, model, field, label in (
        ("competition_ids", Competition, "competitions", "Competitions"),
        ("event_ids", Event, "events", "Events"),
    ):
        if key not in data:
            continue
        ids = data.get(key)
        if not isinstance(ids, list):
            return None, _error(f"{key} must be a list")
        parsed = [_parse_uuid(value) for value in ids]
        if any(value is None for value in parsed):
            return None, _error(f"{key} contains an invalid ID")
        parsed = list(dict.fromkeys(parsed))
        found = list(model.objects.filter(id__in=parsed))
        if len(found) != len(parsed):
            found_ids = {item.id for item in found}
            missing = [str(value) for value in parsed if value not in found_ids]
            return None, _error(f"{label} not found: {', '.join(missing)}")
        fields[field] = found
    return fields, None


@api_view(["GET", "POST"])
@firebase_auth_required(min_role="admin")
def league_divisions(request, league):
    """
    GET: a league's divisions, in order, with their competitions, events and
    the seasons they ran in (newest first).

    POST: add a division at the end.
    {
        "name": "D1",
        "competition_ids": ["uuid", ...],  // Optional
        "event_ids": ["uuid", ...],        // Optional
        "playoff_spots": 4                 // Optional; null for none
    }
    """
    if not League.objects.filter(slug=league).exists():
        return _error(f'League "{league}" not found', status.HTTP_404_NOT_FOUND)
    if request.method == "POST":
        fields, error = _clean_fields(request.data, league)
        if error:
            return error
        competitions = fields.pop("competitions", [])
        events = fields.pop("events", [])
        with transaction.atomic():
            # After the last, even if deletes left gaps in the numbering
            last = Division.objects.filter(league=league).aggregate(
                last=Max("order")
            )["last"]
            division = Division.objects.create(
                league_id=league,
                order=0 if last is None else last + 1,
                **fields,
            )
            division.competitions.set(competitions)
            division.events.set(events)
        logger.info(f"Created division {division}")
        return Response(
            {"division": serialize_divisions(Division.objects.filter(id=division.id))[0]},
            status=status.HTTP_201_CREATED,
        )

    return Response(
        {
            "league": league,
            "divisions": serialize_divisions(Division.objects.filter(league=league)),
        }
    )


@api_view(["PATCH", "DELETE"])
@firebase_auth_required(min_role="admin")
def division_detail(request, division_id):
    """
    PATCH: change a division's name, competitions or events (competition_ids
    and event_ids replace the lists) or playoff_spots. Fields left out are
    unchanged.

    DELETE: delete a division with its groups and brackets. Its competitions,
    events and their matches are kept.
    """
    division = Division.objects.filter(id=division_id).first()
    if not division:
        return _error(f"Division with ID {division_id} not found", status.HTTP_404_NOT_FOUND)

    if request.method == "DELETE":
        name = str(division)
        division.delete()
        logger.info(f"Deleted division {name}")
        return Response({"message": f"Deleted division {name}"})

    fields, error = _clean_fields(request.data, division.league_id, division)
    if error:
        return error
    competitions = fields.pop("competitions", None)
    events = fields.pop("events", None)
    with transaction.atomic():
        for field, value in fields.items():
            setattr(division, field, value)
        division.save()
        if competitions is not None:
            division.competitions.set(competitions)
        if events is not None:
            division.events.set(events)
    logger.info(f"Updated division {division}")
    return Response(
        {"division": serialize_divisions(Division.objects.filter(id=division.id))[0]}
    )


@api_view(["PUT"])
@firebase_auth_required(min_role="admin")
def order_divisions(request, league):
    """
    Set the order a league's divisions show in.
    {"division_ids": ["uuid", ...]} // Every division of the league, once
    """
    if not League.objects.filter(slug=league).exists():
        return _error(f'League "{league}" not found', status.HTTP_404_NOT_FOUND)
    ids = request.data.get("division_ids")
    if not isinstance(ids, list):
        return _error("division_ids must be a list")
    parsed = [_parse_uuid(value) for value in ids]
    current = set(Division.objects.filter(league=league).values_list("id", flat=True))
    if len(set(parsed)) != len(parsed) or set(parsed) != current:
        return _error("division_ids must list each of the league's divisions once")
    with transaction.atomic():
        for order, division_id in enumerate(parsed):
            Division.objects.filter(id=division_id).update(order=order)
    return Response(
        {
            "league": league,
            "divisions": serialize_divisions(Division.objects.filter(league=league)),
        }
    )
