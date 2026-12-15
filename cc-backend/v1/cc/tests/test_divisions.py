"""League divisions: admin management and the public league page."""

from datetime import timedelta

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from cc.models import (
    Competition,
    Division,
    Event,
    EventMatch,
    Group,
    Match,
    PlayoffBracket,
    Ranking,
    RankingItem,
    Team,
)

from .helpers import Fixtures, admin_settings, dev_client, past_season, token_client

MISSING = "00000000-0000-0000-0000-000000000000"


@admin_settings
class DivisionAdminTests(Fixtures, TestCase):
    def setUp(self):
        self.make_base()
        self.client = dev_client()
        self.playoffs = Competition.objects.create(name="League Playoffs")

    def create(self, league="necc", **data):
        return self.client.post(
            reverse("league_divisions", args=[league]),
            {"name": "D1", **data},
            format="json",
        )

    def listed(self, league="necc"):
        return self.client.get(reverse("league_divisions", args=[league])).json()[
            "divisions"
        ]

    def test_create_and_list(self):
        Match.objects.create(
            team1=self.alpha,
            team2=self.bravo,
            date=timezone.now(),
            season=self.season,
            competition=self.competition,
        )
        response = self.create(
            competition_ids=[str(self.competition.id), str(self.playoffs.id)],
            playoff_spots=4,
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.create(name="D2")

        divisions = self.listed()
        self.assertEqual([d["name"] for d in divisions], ["D1", "D2"])
        self.assertEqual([d["order"] for d in divisions], [0, 1])
        self.assertEqual(
            [c["name"] for c in divisions[0]["competitions"]],
            ["League", "League Playoffs"],
        )
        self.assertEqual(divisions[0]["playoff_spots"], 4)
        self.assertEqual([s["name"] for s in divisions[0]["seasons"]], ["Current Season"])
        self.assertEqual(divisions[1]["competitions"], [])
        self.assertEqual(self.listed("pcl"), [])

    def test_events(self):
        lan = Event.objects.create(
            name="Spring LAN",
            start_date=timezone.now(),
            end_date=timezone.now(),
            season=past_season(),
        )
        response = self.create(event_ids=[str(lan.id)])
        self.assertEqual(response.status_code, 201, response.content)
        division = response.json()["division"]
        self.assertEqual([e["name"] for e in division["events"]], ["Spring LAN"])
        # The event's season counts as one the division ran in
        self.assertEqual([s["name"] for s in division["seasons"]], ["Past Season"])

        url = reverse("division_detail", args=[division["id"]])
        for bad in ({"event_ids": "x"}, {"event_ids": ["nope"]}, {"event_ids": [MISSING]}):
            self.assertEqual(
                self.client.patch(url, bad, format="json").status_code, 400, bad
            )
        response = self.client.patch(url, {"event_ids": []}, format="json")
        self.assertEqual(response.json()["division"]["events"], [])
        self.assertTrue(Event.objects.filter(id=lan.id).exists())

    def test_create_validation(self):
        self.create()
        for data in (
            {"name": " "},
            {"name": "d1"},  # Taken in this league, ignoring case
            {"name": "D2", "playoff_spots": 0},
            {"name": "D2", "playoff_spots": True},
            {"name": "D2", "competition_ids": "nope"},
            {"name": "D2", "competition_ids": ["nope"]},
            {"name": "D2", "competition_ids": [MISSING]},
        ):
            self.assertEqual(self.create(**data).status_code, 400, data)
        # The same name in another league is fine
        self.assertEqual(self.create(league="pcl").status_code, 201)
        self.assertEqual(Division.objects.count(), 2)

    def test_update(self):
        division = Division.objects.create(league_id="necc", name="D1", playoff_spots=2)
        division.competitions.add(self.competition)
        Division.objects.create(league_id="necc", name="D2")
        url = reverse("division_detail", args=[division.id])

        response = self.client.patch(
            url,
            {"name": "Division 1", "competition_ids": [str(self.playoffs.id)]},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        division.refresh_from_db()
        self.assertEqual(division.name, "Division 1")
        self.assertEqual(division.playoff_spots, 2)  # Left out, so unchanged
        self.assertEqual(list(division.competitions.all()), [self.playoffs])

        self.client.patch(url, {"playoff_spots": None}, format="json")
        division.refresh_from_db()
        self.assertIsNone(division.playoff_spots)
        self.assertEqual(
            self.client.patch(url, {"name": "d2"}, format="json").status_code, 400
        )
        self.assertEqual(
            self.client.patch(
                reverse("division_detail", args=[MISSING]), {}, format="json"
            ).status_code,
            404,
        )

    def test_delete_keeps_competitions(self):
        division = Division.objects.create(league_id="necc", name="D1")
        division.competitions.add(self.competition)
        Group.objects.create(name="A", division=division, season=self.season)
        PlayoffBracket.objects.create(division=division, season=self.season, round_sizes=[2, 1])

        response = self.client.delete(reverse("division_detail", args=[division.id]))
        self.assertEqual(response.status_code, 200)
        self.assertFalse(Division.objects.exists())
        self.assertFalse(Group.objects.exists())
        self.assertFalse(PlayoffBracket.objects.exists())
        self.assertTrue(Competition.objects.filter(id=self.competition.id).exists())

    def test_order(self):
        d1 = Division.objects.create(league_id="necc", name="D1", order=0)
        d2 = Division.objects.create(league_id="necc", name="D2", order=1)
        Division.objects.create(league_id="pcl", name="Other")
        url = reverse("order_divisions", args=["necc"])

        response = self.client.put(
            url, {"division_ids": [str(d2.id), str(d1.id)]}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([d["name"] for d in response.json()["divisions"]], ["D2", "D1"])
        # Every division of the league, once
        for ids in ([str(d1.id)], [str(d1.id), str(d1.id)], "nope"):
            self.assertEqual(
                self.client.put(url, {"division_ids": ids}, format="json").status_code,
                400,
            )

    def test_requires_admin(self):
        url = reverse("league_divisions", args=["necc"])
        self.assertEqual(APIClient().get(url).status_code, 401)
        client, patcher = token_client({"role": "base"})
        self.addCleanup(patcher.stop)
        self.assertEqual(client.post(url, {"name": "x"}, format="json").status_code, 403)


class PublicLeagueTests(Fixtures, TestCase):
    def setUp(self):
        self.make_base()
        self.client = APIClient()
        self.charlie = Team.objects.create(name="Charlie")
        self.d1 = Division.objects.create(
            league_id="necc", name="D1", order=0, playoff_spots=1
        )
        self.d2 = Division.objects.create(league_id="necc", name="D2", order=1)
        self.d1.competitions.add(self.competition)

    def get(self, **params):
        return self.client.get(reverse("public_league"), {"league": "necc", **params})

    def match(self, team1, team2, winner=None, **kwargs):
        return Match.objects.create(
            team1=team1,
            team2=team2,
            winner=winner,
            status="completed" if winner else "scheduled",
            date=timezone.now() - timedelta(days=1),
            season=kwargs.pop("season", self.season),
            competition=kwargs.pop("competition", self.competition),
            **kwargs,
        )

    def test_divisions_groups_and_playoffs(self):
        self.competition.url = "https://example.com/d1"
        self.competition.save()
        group = Group.objects.create(
            name="Group A", division=self.d1, season=self.season, tiebreaker="necc"
        )
        group.teams.set([self.alpha, self.bravo])
        Group.objects.create(name="Group B", division=self.d1, season=self.season)
        PlayoffBracket.objects.create(division=self.d1, season=self.season, round_sizes=[2, 1])
        self.match(self.alpha, self.bravo, self.alpha)
        # D2's competition this season
        d2_league = Competition.objects.create(name="D2 League")
        self.d2.competitions.add(d2_league)
        self.match(self.alpha, self.charlie, competition=d2_league)

        response = self.get()
        self.assertEqual(response.status_code, 200, response.content)
        body = response.json()
        self.assertEqual(body["season"]["name"], "Current Season")
        self.assertEqual([d["name"] for d in body["divisions"]], ["D1", "D2"])
        d1, d2 = body["divisions"]
        self.assertEqual(d1["url"], "https://example.com/d1")
        self.assertEqual(d1["playoff_spots"], 1)
        self.assertEqual([g["name"] for g in d1["groups"]], ["Group A", "Group B"])
        top = d1["groups"][0]["standings"][0]
        self.assertEqual((top["seed"], top["team"]["name"], top["wins"]), (1, "Alpha", 1))
        self.assertEqual([b["round_sizes"] for b in d1["playoffs"]], [[2, 1]])
        self.assertEqual((d2["groups"], d2["playoffs"], d2["url"]), ([], [], None))

    def test_teams_by_ranking_then_elo(self):
        delta = Team.objects.create(name="Delta", elo=1500)
        Team.objects.filter(id=self.charlie.id).update(elo=1200)
        Team.objects.create(name="Bye")
        self.match(self.alpha, self.bravo, self.bravo)
        self.match(self.charlie, self.bravo)
        self.match(delta, self.alpha, delta)
        Match.objects.create(
            team1=self.alpha, team2=Team.objects.get(name="Bye"), season=self.season,
            competition=self.competition, date=timezone.now(),
        )
        # An older ranking of the season is ignored
        old = Ranking.objects.create(season=self.season)
        RankingItem.objects.create(ranking=old, team=self.charlie, rank=1)
        Ranking.objects.filter(id=old.id).update(date=timezone.now() - timedelta(days=7))
        latest = Ranking.objects.create(season=self.season)
        RankingItem.objects.create(ranking=latest, team=self.alpha, rank=2)
        RankingItem.objects.create(ranking=latest, team=self.bravo, rank=1)

        teams = self.get().json()["divisions"][0]["teams"]
        self.assertEqual(
            [(t["name"], t["rank"], t["wins"], t["losses"]) for t in teams],
            [
                ("Bravo", 1, 1, 0),
                ("Alpha", 2, 0, 2),
                ("Delta", None, 1, 0),  # Unranked: by Elo
                ("Charlie", None, 0, 0),
            ],
        )

    def test_events_matches_count_for_the_division(self):
        lan = Event.objects.create(
            name="LAN",
            start_date=timezone.now(),
            end_date=timezone.now(),
            winner=self.alpha,
        )
        Event.objects.create(  # Not linked, so not shown
            name="Other", start_date=timezone.now(), end_date=timezone.now()
        )
        self.d1.events.add(lan)
        # Only in the event: its teams and record count for D1
        final = self.match(self.charlie, self.alpha, self.charlie, competition=None)
        EventMatch.objects.create(match=final, event=lan)
        # In both D1's competition and the event: still one match
        both = self.match(self.alpha, self.bravo, self.alpha)
        EventMatch.objects.create(match=both, event=lan)

        d1 = self.get().json()["divisions"][0]
        self.assertEqual([e["name"] for e in d1["events"]], ["LAN"])
        self.assertEqual(d1["events"][0]["winner"]["name"], "Alpha")
        records = {t["name"]: (t["wins"], t["losses"]) for t in d1["teams"]}
        self.assertEqual(records, {"Alpha": (1, 1), "Bravo": (0, 1), "Charlie": (1, 0)})

        matches = self.client.get(
            reverse("public_matches"), {"division_id": str(self.d1.id)}
        ).json()["results"]
        self.assertEqual(sorted(m["id"] for m in matches), sorted([str(final.id), str(both.id)]))

    def test_events_show_in_the_seasons_they_ran(self):
        older = past_season()
        now = timezone.now()
        # Its own season is the past one
        past_lan = Event.objects.create(
            name="Past LAN", start_date=now, end_date=now, season=older
        )
        # No season of its own, but a match this season
        cup = Event.objects.create(name="Cup", start_date=now, end_date=now)
        EventMatch.objects.create(
            event=cup, match=self.match(self.alpha, self.bravo, competition=None)
        )
        # The only link to D2, so its seasons come from events alone
        self.d2.events.set([past_lan, cup])

        def d2_events(season):
            body = self.get(season_id=str(season.id)).json()
            d2 = next(d for d in body["divisions"] if d["name"] == "D2")
            return [e["name"] for e in d2["events"]]

        self.assertEqual(d2_events(self.season), ["Cup"])
        self.assertEqual(d2_events(older), ["Past LAN"])

    def test_matches_filter_with_an_unknown_division(self):
        self.match(self.alpha, self.bravo)
        response = self.client.get(reverse("public_matches"), {"division_id": MISSING})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"], [])

    def test_seasons_and_choosing_one(self):
        older = past_season()
        old_league = Competition.objects.create(name="Old League")
        self.d2.competitions.add(old_league)
        self.match(self.alpha, self.bravo)
        self.match(self.alpha, self.bravo, season=older, competition=old_league)

        body = self.get().json()
        self.assertEqual([s["name"] for s in body["seasons"]], ["Current Season", "Past Season"])
        self.assertEqual([d["name"] for d in body["divisions"]], ["D1"])

        old = self.get(season_id=str(older.id)).json()
        self.assertEqual(old["season"]["name"], "Past Season")
        self.assertEqual([d["name"] for d in old["divisions"]], ["D2"])

    def test_defaults_to_most_recent_season_when_none_is_current(self):
        self.d1.competitions.clear()
        self.d1.competitions.add(Competition.objects.create(name="Old"))
        self.match(
            self.alpha,
            self.bravo,
            season=past_season(),
            competition=self.d1.competitions.get(),
        )
        self.assertEqual(self.get().json()["season"]["name"], "Past Season")

    def test_unknown_league_is_empty(self):
        body = self.client.get(reverse("public_league"), {"league": "nobody"}).json()
        self.assertEqual((body["seasons"], body["season"], body["divisions"]), ([], None, []))

    def test_errors(self):
        self.assertEqual(self.client.get(reverse("public_league")).status_code, 400)
        self.assertEqual(self.get(season_id="nope").status_code, 400)
        self.assertEqual(self.get(season_id=MISSING).status_code, 404)
