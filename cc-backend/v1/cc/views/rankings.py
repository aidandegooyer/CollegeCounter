"""Admin management of ranking snapshots (models.Ranking), the site's ranking weeks."""

import logging

from django.db.models import Count, Prefetch
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from ..middleware import firebase_auth_required
from ..models import Ranking, RankingItem
from .utils import safe_parse_datetime

logger = logging.getLogger(__name__)


def clean_snapshot_date(value):
    """A snapshot date from a request, or ValueError if it's invalid or in the future."""
    try:
        date = safe_parse_datetime(value) if isinstance(value, str) else None
    except (ValueError, OverflowError):
        date = None
    if date is None:
        raise ValueError("date must be an ISO date and time")
    if date > timezone.now():
        raise ValueError("date can't be in the future")
    return date


def _snapshots():
    return (
        Ranking.objects.select_related("season")
        .annotate(team_count=Count("ranking_items"))
        .prefetch_related(
            Prefetch(
                "ranking_items",
                queryset=RankingItem.objects.filter(rank=1).select_related("team"),
                to_attr="leaders",
            )
        )
        .order_by("-date")
    )


def _serialize(ranking):
    leader = ranking.leaders[0].team if ranking.leaders else None
    return {
        "id": str(ranking.id),
        "date": ranking.date.isoformat(),
        "season": (
            {"id": str(ranking.season.id), "name": ranking.season.name}
            if ranking.season
            else None
        ),
        "team_count": ranking.team_count,
        "leader": {"id": str(leader.id), "name": leader.name} if leader else None,
    }


@api_view(["GET"])
@firebase_auth_required(min_role="admin")
def list_ranking_snapshots(request):
    """Every ranking snapshot, newest first, with its team count and #1 team."""
    return Response({"snapshots": [_serialize(r) for r in _snapshots()]})


@api_view(["PATCH", "DELETE"])
@firebase_auth_required(min_role="admin")
def ranking_snapshot_detail(request, ranking_id):
    """
    PATCH: move a snapshot to another date. Its ranks and Elo stay as they are.
    {"date": "2026-10-05T12:00:00Z"} // Not in the future

    DELETE: delete a snapshot. Team Elo isn't affected.
    """
    ranking = Ranking.objects.filter(id=ranking_id).first()
    if not ranking:
        return Response(
            {"error": f"Ranking snapshot {ranking_id} not found"},
            status=status.HTTP_404_NOT_FOUND,
        )

    if request.method == "DELETE":
        name = str(ranking)
        ranking.delete()
        logger.info(f"Deleted {name}")
        return Response({"message": f"Deleted {name}"})

    try:
        date = clean_snapshot_date(request.data.get("date"))
    except ValueError as e:
        return Response({"error": str(e)}, status=status.HTTP_400_BAD_REQUEST)
    logger.info(f"Moving {ranking} to {date}")
    ranking.date = date
    ranking.save(update_fields=["date"])
    return Response({"snapshot": _serialize(_snapshots().get(id=ranking.id))})
