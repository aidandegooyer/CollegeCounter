"""Leagues: admin management, the public list and the migration that added them."""

from importlib import import_module

from django.apps import apps
from django.test import TestCase
from django.urls import reverse
from rest_framework.test import APIClient

from cc.models import Competition, Division, Group, League, PlayoffBracket

from .helpers import Fixtures, admin_settings, dev_client, token_client

SEEDED = ["pcl", "necc", "longhorn", "ccl"]


@admin_settings
class LeagueAdminTests(Fixtures, TestCase):
    def setUp(self):
        self.make_base()
        self.client = dev_client()

    def listed(self):
        return self.client.get(reverse("leagues")).json()["leagues"]

    def create(self, **data):
        return self.client.post(
            reverse("leagues"), {"slug": "lan", "title": "LAN League", **data}, format="json"
        )

    def patch(self, league, **data):
        return self.client.patch(
            reverse("league_detail", args=[league]), data, format="json"
        )

    def test_the_sites_leagues_are_there_to_start(self):
        leagues = self.listed()
        self.assertEqual([league["slug"] for league in leagues], SEEDED)
        necc = leagues[1]
        self.assertEqual(necc["title"], "NECC")
        self.assertTrue(necc["logo_on_light"])
        self.assertEqual(necc["division_count"], 0)

    def test_create(self):
        response = self.create(
            slug=" Big-LAN ",
            full_name="The Big LAN League",
            abbreviation="BLL",
            description="Twice a year.",
            picture="https://example.com/logo.png",
            logo_on_light=True,
        )
        self.assertEqual(response.status_code, 201, response.content)
        league = response.json()["league"]
        self.assertEqual(league["slug"], "big-lan")
        self.assertEqual(league["order"], len(SEEDED))
        self.assertEqual(league["picture"], "https://example.com/logo.png")
        self.assertEqual(self.listed()[-1]["slug"], "big-lan")
        # Divisions can be added to it right away
        response = self.client.post(
            reverse("league_divisions", args=["big-lan"]), {"name": "D1"}, format="json"
        )
        self.assertEqual(response.status_code, 201, response.content)

    def test_create_rejects_bad_fields(self):
        for data, message in (
            ({"slug": ""}, "slug is required"),
            ({"slug": "two words"}, "slug must be"),
            ({"slug": "-lan"}, "slug must be"),
            ({"slug": "order"}, "can't be used"),
            ({"slug": "necc"}, "already a league at"),
            ({"title": " "}, "title is required"),
            ({"title": "necc"}, "already a league named"),
            ({"abbreviation": "X" * 11}, "10 characters"),
            ({"picture": "not a url"}, "picture must be"),
            ({"logo_on_light": "yes"}, "logo_on_light"),
        ):
            with self.subTest(data=data):
                response = self.create(**data)
                self.assertEqual(response.status_code, 400)
                self.assertIn(message, response.json()["error"])
        self.assertEqual(League.objects.count(), len(SEEDED))

    def test_update(self):
        response = self.patch(
            "pcl", title="PlayVS", description=None, picture="", logo_on_light=True
        )
        self.assertEqual(response.status_code, 200, response.content)
        pcl = League.objects.get(slug="pcl")
        self.assertEqual(
            (pcl.title, pcl.description, pcl.picture, pcl.logo_on_light),
            ("PlayVS", "", None, True),
        )
        # Untouched fields stay
        self.assertEqual(pcl.full_name, "PlayVS College League")

    def test_update_requires_a_title(self):
        for title in ("", "  ", None):
            with self.subTest(title=title):
                self.assertEqual(self.patch("pcl", title=title).status_code, 400)
        self.assertEqual(League.objects.get(slug="pcl").title, "PCL")

    def test_update_rejects_slug_and_duplicate_titles(self):
        self.assertEqual(self.patch("pcl", slug="playvs").status_code, 400)
        # Sending its own slug back is fine
        self.assertEqual(self.patch("pcl", slug="pcl").status_code, 200)
        response = self.patch("pcl", title="NECC")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.patch("nobody", title="x").status_code, 404)

    def test_delete_takes_its_divisions(self):
        division = Division.objects.create(league_id="necc", name="D1")
        division.competitions.add(self.competition)
        Group.objects.create(division=division, season=self.season, name="A")
        PlayoffBracket.objects.create(
            division=division, season=self.season, round_sizes=[2, 1]
        )
        Division.objects.create(league_id="pcl", name="D1")
        response = self.client.delete(reverse("league_detail", args=["necc"]))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(League.objects.filter(slug="necc").exists())
        self.assertEqual(list(Division.objects.values_list("league_id", flat=True)), ["pcl"])
        self.assertFalse(Group.objects.exists())
        self.assertFalse(PlayoffBracket.objects.exists())
        # Its competition is kept
        self.assertTrue(Competition.objects.filter(id=self.competition.id).exists())

    def test_new_leagues_go_last_after_a_delete(self):
        self.client.delete(reverse("league_detail", args=["necc"]))
        # Orders are now 0, 2, 3: a new league must sort after ccl (3)
        self.assertEqual(self.create(slug="aaa", title="AAA").status_code, 201)
        self.assertEqual(
            [league["slug"] for league in self.listed()], ["pcl", "longhorn", "ccl", "aaa"]
        )

    def test_order(self):
        url = reverse("order_leagues")
        new_order = ["ccl", "necc", "pcl", "longhorn"]
        response = self.client.put(url, {"slugs": new_order}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([league["slug"] for league in self.listed()], new_order)
        for slugs in (
            ["ccl"], new_order + ["ccl"], ["x", "necc", "pcl", "longhorn"], "ccl", None
        ):
            response = self.client.put(url, {"slugs": slugs}, format="json")
            self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.put(url, {}, format="json").status_code, 400)

    def test_divisions_of_an_unknown_league(self):
        url = reverse("league_divisions", args=["nobody"])
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(
            self.client.post(url, {"name": "D1"}, format="json").status_code, 404
        )
        response = self.client.put(
            reverse("order_divisions", args=["nobody"]), {"division_ids": []}, format="json"
        )
        self.assertEqual(response.status_code, 404)

    def test_picture_upload_of_an_unknown_league(self):
        response = self.client.post(reverse("upload_league_picture", args=["nobody"]))
        self.assertEqual(response.status_code, 404)

    def test_requires_admin(self):
        self.assertEqual(APIClient().get(reverse("leagues")).status_code, 401)
        client, patcher = token_client({"role": "base"})
        self.addCleanup(patcher.stop)
        for method, url in (
            ("post", reverse("leagues")),
            ("patch", reverse("league_detail", args=["necc"])),
            ("delete", reverse("league_detail", args=["necc"])),
            ("put", reverse("order_leagues")),
            ("post", reverse("upload_league_picture", args=["necc"])),
        ):
            with self.subTest(method=method, url=url):
                self.assertEqual(getattr(client, method)(url).status_code, 403)
        self.assertTrue(League.objects.filter(slug="necc").exists())


class PublicLeaguesTests(TestCase):
    def results(self):
        return APIClient().get(reverse("public_leagues")).json()["results"]

    def test_lists_leagues_in_order(self):
        for slug in SEEDED:
            # Two, to check a league isn't listed once per division
            Division.objects.create(league_id=slug, name="D1")
            Division.objects.create(league_id=slug, name="D2")
        League.objects.filter(slug="ccl").update(order=0)
        League.objects.filter(slug="pcl").update(order=3)
        results = self.results()
        self.assertEqual([r["slug"] for r in results], ["ccl", "necc", "longhorn", "pcl"])
        self.assertEqual(
            set(results[0]),
            {
                "slug", "title", "full_name", "abbreviation", "description",
                "picture", "logo_on_light",
            },
        )

    def test_a_league_without_divisions_is_hidden(self):
        self.assertEqual(self.results(), [])
        Division.objects.create(league_id="necc", name="D1")
        self.assertEqual([r["slug"] for r in self.results()], ["necc"])


class SeedMigrationTests(TestCase):
    """0018_leagues_table: the site's leagues, plus any other a division named."""

    def test_adds_a_league_for_each_other_division_slug(self):
        migration = import_module("cc.migrations.0018_leagues_table")
        League.objects.all().delete()
        # FK checks are deferred until the test ends, by when the league exists
        Division.objects.create(league_id="old-league", name="D1")
        migration.add_leagues(apps, None)
        self.assertEqual(
            list(League.objects.values_list("slug", "title", "order")),
            [
                ("pcl", "PCL", 0),
                ("necc", "NECC", 1),
                ("longhorn", "Longhorn League", 2),
                ("ccl", "Canadian Collegiate League (CCL)", 3),
                ("old-league", "OLD-LEAGUE", 4),
            ],
        )
