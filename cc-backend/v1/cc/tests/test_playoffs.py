"""Playoff brackets: shape, admin editing and the public league page."""

from datetime import timedelta

from django.test import SimpleTestCase, TestCase
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from cc.models import (
    Competition,
    Division,
    Event,
    EventMatch,
    Match,
    PlayoffBracket,
    PlayoffSlot,
    Team,
)
from cc.playoffs import clean_round_sizes, round_name

from .helpers import Fixtures, admin_settings, dev_client, past_season, token_client


class BracketShapeTests(SimpleTestCase):
    def test_round_sizes_validation(self):
        for good in ([1], [5, 2, 1], [64], [3, 3, 3]):
            self.assertEqual(clean_round_sizes(good), (good, None))
        for bad in ([], [0], [65], ["2"], [True], [2.5], None, "4,2,1", [1] * 11):
            sizes, error = clean_round_sizes(bad)
            self.assertIsNone(sizes, bad)
            self.assertTrue(error)

    def test_round_names(self):
        self.assertEqual(
            [round_name([8, 4, 2, 1], r) for r in (1, 2, 3, 4)],
            ["Round 1", "Quarterfinals", "Semifinals", "Final"],
        )
        self.assertEqual(
            [round_name([5, 2, 1], r) for r in (1, 2, 3)],
            ["Quarterfinals", "Semifinals", "Final"],
        )
        self.assertEqual(round_name([1], 1), "Final")


class PlayoffFixtures(Fixtures):
    def make_base(self):
        super().make_base()
        self.charlie = Team.objects.create(name="Charlie")
        self.delta = Team.objects.create(name="Delta")
        self.division = Division.objects.create(league_id="necc", name="D1")
        self.division.competitions.add(self.competition)

    def match(self, team1, team2, days_ago=1, **kwargs):
        return Match.objects.create(
            team1=team1,
            team2=team2,
            date=timezone.now() - timedelta(days=days_ago),
            season=kwargs.pop("season", self.season),
            competition=kwargs.pop("competition", self.competition),
            **kwargs,
        )

    def bracket(self, round_sizes=(2, 1), **kwargs):
        return PlayoffBracket.objects.create(
            division=kwargs.pop("division", self.division),
            season=kwargs.pop("season", self.season),
            round_sizes=list(round_sizes),
            **kwargs,
        )


@admin_settings
class PlayoffAdminTests(PlayoffFixtures, TestCase):
    def setUp(self):
        self.make_base()
        self.client = dev_client()

    def scope(self):
        return {"division_id": str(self.division.id), "season_id": str(self.season.id)}

    def create(self, round_sizes, name="Playoffs"):
        return self.client.post(
            reverse("create_playoff_bracket"),
            {**self.scope(), "name": name, "round_sizes": round_sizes},
            format="json",
        )

    def update(self, bracket, **data):
        return self.client.patch(
            reverse("update_playoff_bracket", args=[bracket.id]), data, format="json"
        )

    def listed(self):
        return self.client.get(reverse("list_playoff_brackets"), self.scope()).json()[
            "brackets"
        ]

    def set_slot(self, bracket, round_number, position, **data):
        return self.client.put(
            reverse("set_playoff_slot", args=[bracket.id]),
            {"round": round_number, "position": position, **data},
            format="json",
        )

    def test_create_list_and_delete(self):
        self.assertEqual(self.listed(), [])
        # 9 teams: 4 matches and a bye, then semifinals and the final
        response = self.create([5, 2, 1], name="Upper Bracket")
        self.assertEqual(response.status_code, 201, response.content)
        bracket = response.json()["bracket"]
        self.assertEqual(bracket["name"], "Upper Bracket")
        self.assertEqual((bracket["rounds"], bracket["round_sizes"]), (3, [5, 2, 1]))
        self.assertEqual(bracket["round_names"], ["Quarterfinals", "Semifinals", "Final"])
        self.assertEqual(self.create([2, 1], name="Lower Bracket").status_code, 201)

        self.assertEqual(
            [b["name"] for b in self.listed()], ["Upper Bracket", "Lower Bracket"]
        )

        match = self.match(self.alpha, self.bravo)
        response = self.client.delete(reverse("delete_playoff_bracket", args=[bracket["id"]]))
        self.assertEqual(response.status_code, 200)
        self.assertEqual([b["name"] for b in self.listed()], ["Lower Bracket"])
        self.assertTrue(Match.objects.filter(id=match.id).exists())

    def test_validation(self):
        for value in ([], [0], [65], 8, ["2"], None):
            self.assertEqual(self.create(value).status_code, 400, value)
        self.assertEqual(self.create([2, 1], name=" ").status_code, 400)
        self.create([2, 1])
        # Names are unique in the division season, ignoring case
        self.assertEqual(self.create([2, 1], name="playoffs").status_code, 400)
        self.assertEqual(PlayoffBracket.objects.count(), 1)

    def test_rename(self):
        bracket = self.bracket()
        self.bracket(name="Lower Bracket")
        response = self.update(bracket, name="Upper Bracket")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["bracket"]["name"], "Upper Bracket")
        self.assertEqual(self.update(bracket, name="lower bracket").status_code, 400)
        self.assertEqual(self.update(bracket, round_sizes=[]).status_code, 400)
        bracket.refresh_from_db()
        self.assertEqual((bracket.name, bracket.round_sizes), ("Upper Bracket", [2, 1]))

    def test_reshaping_removes_slots_that_no_longer_fit(self):
        bracket = self.bracket([4, 2, 1])
        first = self.match(self.alpha, self.bravo)
        PlayoffSlot.objects.create(bracket=bracket, round=1, position=1, match=first)
        PlayoffSlot.objects.create(bracket=bracket, round=1, position=4, bye_team=self.delta)
        PlayoffSlot.objects.create(
            bracket=bracket, round=3, position=1, match=self.match(self.alpha, self.charlie)
        )

        # The first round goes, so its two slots do; the final stays the final
        response = self.update(bracket, round_sizes=[2, 1])
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["slots_removed"], 2)
        self.assertEqual(
            list(bracket.slots.values_list("round", "position")), [(2, 1)]
        )

        # Same number of rounds, smaller ones: slots past the new size go
        PlayoffSlot.objects.create(bracket=bracket, round=1, position=2, bye_team=self.delta)
        response = self.update(bracket, round_sizes=[1, 1])
        self.assertEqual(response.json()["slots_removed"], 1)

    def test_rounds_line_up_from_the_final(self):
        bracket = self.bracket([4, 2, 1])
        qf = self.match(self.alpha, self.bravo)
        sf = self.match(self.alpha, self.charlie)
        final = self.match(self.alpha, self.delta)
        for round_number, position, match in ((1, 2, qf), (2, 1, sf), (3, 1, final)):
            PlayoffSlot.objects.create(
                bracket=bracket, round=round_number, position=position, match=match
            )

        def slots():
            return set(bracket.slots.values_list("round", "position", "match_id"))

        # A new first round: every filled slot keeps its round
        response = self.update(bracket, round_sizes=[8, 4, 2, 1])
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["slots_removed"], 0)
        self.assertEqual(slots(), {(2, 2, qf.id), (3, 1, sf.id), (4, 1, final.id)})
        names = response.json()["bracket"]["round_names"]
        self.assertEqual(names[3], "Final")

        # Dropping the first two rounds drops their slots; the rest move up
        response = self.update(bracket, round_sizes=[2, 1])
        self.assertEqual(response.json()["slots_removed"], 1)
        self.assertEqual(slots(), {(1, 1, sf.id), (2, 1, final.id)})

    def test_set_match_bye_and_replace_bye(self):
        bracket = self.bracket()
        match = self.match(self.alpha, self.bravo)

        response = self.set_slot(bracket, 1, 1, match_id=str(match.id))
        self.assertEqual(response.status_code, 200, response.content)
        response = self.set_slot(bracket, 1, 2, bye_team_id=str(self.charlie.id))
        slots = response.json()["bracket"]["slots"]
        self.assertEqual(slots[0]["match"]["team1"]["name"], "Alpha")
        self.assertEqual(slots[1]["bye_team"]["name"], "Charlie")
        self.assertIsNone(slots[1]["match"])

        # A bye is replaced by an existing match later
        later = self.match(self.charlie, self.delta)
        self.set_slot(bracket, 1, 2, match_id=str(later.id))
        slot = bracket.slots.get(round=1, position=2)
        self.assertEqual((slot.match, slot.bye_team), (later, None))

        # Neither clears the slot
        self.set_slot(bracket, 1, 2)
        self.assertFalse(bracket.slots.filter(round=1, position=2).exists())

    def test_slot_validation(self):
        bracket = self.bracket()
        match = self.match(self.alpha, self.bravo)
        self.set_slot(bracket, 1, 1, match_id=str(match.id))

        response = self.set_slot(bracket, 2, 1, match_id=str(match.id))
        self.assertEqual(response.status_code, 400)
        self.assertIn("Semifinals #1", response.json()["error"])
        # Re-saving the same slot with its own match is fine
        self.assertEqual(self.set_slot(bracket, 1, 1, match_id=str(match.id)).status_code, 200)

        # Byes can go in any round
        self.assertEqual(
            self.set_slot(bracket, 2, 1, bye_team_id=str(self.alpha.id)).status_code, 200
        )
        self.assertEqual(
            self.set_slot(
                bracket, 1, 2, match_id=str(match.id), bye_team_id=str(self.alpha.id)
            ).status_code,
            400,
        )
        for round_number, position in ((0, 1), (3, 1), (1, 3), (2, 2), ("1", 1)):
            self.assertEqual(
                self.set_slot(bracket, round_number, position).status_code, 400,
                (round_number, position),
            )
        self.assertEqual(self.set_slot(bracket, 1, 2, match_id="nope").status_code, 400)
        self.assertEqual(self.set_slot(bracket, 1, 2, bye_team_id="nope").status_code, 400)

    def test_candidate_matches(self):
        # The division's playoffs, imported as their own competition
        playoffs = Competition.objects.create(name="League Playoffs")
        self.division.competitions.add(playoffs)
        newest = self.match(self.alpha, self.bravo, days_ago=1, competition=playoffs)
        older = self.match(self.charlie, self.delta, days_ago=5)
        outside = self.match(
            self.alpha, self.delta, days_ago=3,
            competition=Competition.objects.create(name="Other"),
        )
        self.match(self.alpha, self.charlie, season=past_season())

        url = reverse("list_playoff_candidate_matches")
        division = self.client.get(url, self.scope()).json()["matches"]
        self.assertEqual([m["id"] for m in division], [str(newest.id), str(older.id)])
        self.assertEqual(division[0]["competition_name"], "League Playoffs")
        everything = self.client.get(url, {"season_id": str(self.season.id)}).json()
        self.assertEqual(
            [m["id"] for m in everything["matches"]],
            [str(newest.id), str(outside.id), str(older.id)],
        )
        self.assertEqual(self.client.get(url).status_code, 400)

    def test_candidate_matches_include_the_divisions_events(self):
        lan = Event.objects.create(
            name="LAN", start_date=timezone.now(), end_date=timezone.now()
        )
        self.division.events.add(lan)
        at_lan = self.match(self.alpha, self.bravo, competition=None)
        EventMatch.objects.create(event=lan, match=at_lan)
        # The same event's match from another season isn't a candidate
        EventMatch.objects.create(
            event=lan,
            match=self.match(self.alpha, self.bravo, competition=None, season=past_season()),
        )
        matches = self.client.get(
            reverse("list_playoff_candidate_matches"), self.scope()
        ).json()["matches"]
        self.assertEqual([m["id"] for m in matches], [str(at_lan.id)])

    def test_a_bye_moves_with_its_round(self):
        bracket = self.bracket([4, 2, 1])
        PlayoffSlot.objects.create(bracket=bracket, round=2, position=1, bye_team=self.delta)
        response = self.update(bracket, round_sizes=[2, 1])
        self.assertEqual(response.status_code, 200, response.content)
        slot = bracket.slots.get()
        self.assertEqual((slot.round, slot.position, slot.bye_team), (1, 1, self.delta))

    def test_requires_admin(self):
        response = APIClient().get(reverse("list_playoff_brackets"), self.scope())
        self.assertEqual(response.status_code, 401)
        client, patcher = token_client({"role": "base"})
        self.addCleanup(patcher.stop)
        response = client.post(
            reverse("create_playoff_bracket"),
            {**self.scope(), "name": "x", "round_sizes": [2, 1]},
            format="json",
        )
        self.assertEqual(response.status_code, 403)


class PublicPlayoffTests(PlayoffFixtures, TestCase):
    def setUp(self):
        self.make_base()

    def standings(self):
        body = APIClient().get(
            reverse("public_league"),
            {"league": "necc", "season_id": str(self.season.id)},
        ).json()
        return body["divisions"][0]

    def test_no_bracket(self):
        self.match(self.alpha, self.bravo)  # So the division ran this season
        self.assertEqual(self.standings()["playoffs"], [])

    def test_bracket_on_league_page(self):
        bracket = self.bracket(name="Upper Bracket")
        self.bracket([1], name="Lower Bracket")
        final = self.match(self.alpha, self.bravo, winner=self.alpha, status="completed")
        PlayoffSlot.objects.create(bracket=bracket, round=2, position=1, match=final)
        PlayoffSlot.objects.create(bracket=bracket, round=1, position=1, bye_team=self.charlie)

        brackets = self.standings()["playoffs"]
        self.assertEqual([b["name"] for b in brackets], ["Upper Bracket", "Lower Bracket"])
        playoffs = brackets[0]
        self.assertEqual(playoffs["round_names"], ["Semifinals", "Final"])
        self.assertEqual([(s["round"], s["position"]) for s in playoffs["slots"]], [(1, 1), (2, 1)])
        self.assertEqual(playoffs["slots"][1]["match"]["winner_id"], str(self.alpha.id))

    def test_deleted_match_or_team_empties_the_slot(self):
        bracket = self.bracket()
        match = self.match(self.alpha, self.bravo)
        PlayoffSlot.objects.create(bracket=bracket, round=1, position=1, match=match)
        PlayoffSlot.objects.create(bracket=bracket, round=1, position=2, bye_team=self.delta)
        match.delete()
        self.delta.delete()
        self.assertEqual(self.standings()["playoffs"][0]["slots"], [])


@admin_settings
class MergeTeamsPlayoffTests(PlayoffFixtures, TestCase):
    def setUp(self):
        self.make_base()

    def test_merge_moves_byes(self):
        bracket = self.bracket()
        slot = PlayoffSlot.objects.create(bracket=bracket, round=1, position=1, bye_team=self.bravo)
        response = dev_client().post(
            reverse("merge_teams"),
            {"primary_team_id": str(self.alpha.id), "secondary_team_id": str(self.bravo.id)},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        slot.refresh_from_db()
        self.assertEqual(slot.bye_team, self.alpha)
