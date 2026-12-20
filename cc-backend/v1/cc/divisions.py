"""What a league division (models.Division) covers in a season."""

from collections import defaultdict

from django.db.models import Q

from .models import Event, Group, Match, Participant, PlayoffBracket


def division_seasons(divisions):
    """
    {division_id: {season_id, ...}}: the seasons each division ran in, from
    its competitions' matches and entries, its events (their season and their
    matches'), and any groups or brackets it has.
    """
    divisions = list(divisions)
    by_competition = defaultdict(set)
    for division in divisions:
        for competition in division.competitions.all():
            by_competition[competition.id].add(division.id)

    seasons = defaultdict(set)
    for source in (Participant, Match):
        for competition_id, season_id in (
            source.objects.filter(
                competition_id__in=by_competition, season__isnull=False
            )
            .values_list("competition_id", "season_id")
            .distinct()
        ):
            for division_id in by_competition[competition_id]:
                seasons[division_id].add(season_id)
    by_event = defaultdict(set)
    for division in divisions:
        for event in division.events.all():
            by_event[event.id].add(division.id)
    event_seasons = list(
        Event.objects.filter(id__in=by_event, season__isnull=False).values_list(
            "id", "season_id"
        )
    ) + list(
        Match.objects.filter(
            event_matches__event_id__in=by_event, season__isnull=False
        )
        .values_list("event_matches__event_id", "season_id")
        .distinct()
    )
    for event_id, season_id in event_seasons:
        for division_id in by_event[event_id]:
            seasons[division_id].add(season_id)
    for model in (Group, PlayoffBracket):
        for division_id, season_id in model.objects.filter(
            division__in=divisions
        ).values_list("division_id", "season_id"):
            seasons[division_id].add(season_id)
    return seasons


def division_match_filter(division):
    """
    A Q for every match a division covers (any season): those in its
    competitions or its events. Built from id subqueries, so a match that is
    in both (or in two of its events) is still one row.
    """
    return Q(
        id__in=Match.objects.filter(competition__divisions=division).values("id")
    ) | Q(
        id__in=Match.objects.filter(event_matches__event__divisions=division).values(
            "id"
        )
    )


def division_competition_matches(division, season):
    """
    The division's matches that season from its competitions only. Group
    standings use these: event matches (often against outside teams) don't
    count toward a group's records.
    """
    return Match.objects.filter(competition__divisions=division, season=season)


def division_matches(division, season):
    """The division's matches that season, from its competitions and events."""
    return Match.objects.filter(division_match_filter(division), season=season)


def division_team_ids(division, season):
    """
    Teams entered in any of the division's competitions that season, or
    playing any of its matches (competitions' or events') that season.
    """
    team_ids = set(
        Participant.objects.filter(
            competition__divisions=division, team__isnull=False
        )
        .filter(Q(season=season) | Q(season__isnull=True))
        .values_list("team_id", flat=True)
    )
    for team1_id, team2_id in division_matches(division, season).values_list(
        "team1_id", "team2_id"
    ):
        team_ids.update((team1_id, team2_id))
    return team_ids
