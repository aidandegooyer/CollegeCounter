# Leagues move from the frontend into the database; a division's league
# becomes a foreign key on the same column (the slug).

import django.db.models.deletion
import uuid
from django.db import migrations, models


# The leagues the frontend defined before leagues were kept here
LEAGUES = [
    {
        "slug": "pcl",
        "title": "PCL",
        "full_name": "PlayVS College League",
        "abbreviation": "PCL",
        "description": "PlayVS College League. Premier and Ranked Collegiate "
        "Counter-Strike Competition.",
    },
    {
        "slug": "necc",
        "title": "NECC",
        "full_name": "National Esports Collegiate Conference",
        "abbreviation": "NECC",
        "description": "The National Esports Collegiate Conference (NECC). "
        "Collegiate competiton ranging from Division 1 to Division IV.",
        "logo_on_light": True,
    },
    {
        "slug": "longhorn",
        "title": "Longhorn League",
        "full_name": "Longhorn League",
        "abbreviation": "LHL",
        "description": "A grassroots collegiate league founded created by the "
        "University of Texas at Austin.",
    },
    {
        "slug": "ccl",
        "title": "Canadian Collegiate League (CCL)",
        "full_name": "Canadian Collegiate League",
        "abbreviation": "CCL",
        "description": "Exclusive collegiate competition for schools in located "
        "in the true north.",
    },
]


def add_leagues(apps, schema_editor):
    League = apps.get_model("cc", "League")
    Division = apps.get_model("cc", "Division")
    for order, fields in enumerate(LEAGUES):
        League.objects.create(order=order, **fields)
    # Any other league a division names, so every division keeps its league
    known = {fields["slug"] for fields in LEAGUES}
    others = sorted(
        set(Division.objects.values_list("league", flat=True)) - known
    )
    for order, slug in enumerate(others, start=len(LEAGUES)):
        League.objects.create(
            slug=slug, title=slug.upper(), abbreviation=slug[:10].upper(), order=order
        )


class Migration(migrations.Migration):

    dependencies = [
        ("cc", "0017_division_events"),
    ]

    operations = [
        migrations.CreateModel(
            name="League",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4,
                        editable=False,
                        primary_key=True,
                        serialize=False,
                    ),
                ),
                (
                    "slug",
                    models.SlugField(
                        help_text="Its address, /leagues/<slug>; fixed once created",
                        unique=True,
                    ),
                ),
                (
                    "title",
                    models.CharField(
                        help_text='Short name, e.g. "NECC"', max_length=50
                    ),
                ),
                (
                    "full_name",
                    models.CharField(
                        blank=True,
                        help_text="Shown under the title on its page, if different",
                        max_length=100,
                    ),
                ),
                (
                    "abbreviation",
                    models.CharField(
                        blank=True,
                        help_text="Shown in the navbar and admin when there's no logo",
                        max_length=10,
                    ),
                ),
                (
                    "description",
                    models.TextField(
                        blank=True, help_text="Shown under the heading on its page"
                    ),
                ),
                (
                    "picture",
                    models.URLField(blank=True, help_text="Logo URL", null=True),
                ),
                (
                    "logo_on_light",
                    models.BooleanField(
                        default=False,
                        help_text="Show the logo on a light backdrop (for dark logos)",
                    ),
                ),
                (
                    "order",
                    models.PositiveIntegerField(
                        default=0, help_text="0 is shown first"
                    ),
                ),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "ordering": ["order", "title"],
            },
        ),
        migrations.RunPython(add_leagues, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="division",
            name="league",
            field=models.ForeignKey(
                db_column="league",
                on_delete=django.db.models.deletion.CASCADE,
                related_name="divisions",
                to="cc.league",
                to_field="slug",
            ),
        ),
    ]
