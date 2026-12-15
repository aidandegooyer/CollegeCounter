"""Admin management of the leagues the site covers (each has a page and divisions)."""

import logging
import re

from django.db import transaction
from django.db.models import Max
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from ..competition_urls import clean_competition_url
from ..middleware import firebase_auth_required
from ..models import Division, League
from .groups import _error

logger = logging.getLogger(__name__)

SLUG_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
# Taken by other admin routes under leagues/
RESERVED_SLUGS = {"order"}

# Text fields: (max length, required)
TEXT_FIELDS = {
    "title": (50, True),
    "full_name": (100, False),
    "abbreviation": (10, False),
    "description": (2000, False),
}


def serialize_league(league, division_count=None):
    return {
        "id": str(league.id),
        "slug": league.slug,
        "title": league.title,
        "full_name": league.full_name,
        "abbreviation": league.abbreviation,
        "description": league.description,
        "picture": league.picture,
        "logo_on_light": league.logo_on_light,
        "order": league.order,
        **({} if division_count is None else {"division_count": division_count}),
    }


def _serialize_all():
    counts = {}
    for slug in Division.objects.values_list("league_id", flat=True):
        counts[slug] = counts.get(slug, 0) + 1
    return [
        serialize_league(league, counts.get(league.slug, 0))
        for league in League.objects.all()
    ]


def _clean_fields(data, league=None):
    """
    Validate the editable fields present in data (all required ones when
    creating). Returns (fields, error).
    """
    fields = {}
    for name, (max_length, required) in TEXT_FIELDS.items():
        if name not in data:
            if required and league is None:
                return None, _error(f"{name} is required")
            continue
        value = data.get(name)
        # null clears an optional field; a required one then reports missing
        if value is None:
            value = ""
        if not isinstance(value, str):
            return None, _error(f"{name} must be text")
        value = value.strip()
        if required and not value:
            return None, _error(f"{name} is required")
        if len(value) > max_length:
            return None, _error(f"{name} must be {max_length} characters or fewer")
        fields[name] = value

    if "title" in fields:
        duplicates = League.objects.filter(title__iexact=fields["title"])
        if league is not None:
            duplicates = duplicates.exclude(id=league.id)
        if duplicates.exists():
            return None, _error(f'There is already a league named "{fields["title"]}"')

    if "picture" in data:
        try:
            fields["picture"] = clean_competition_url(data.get("picture"))
        except ValueError:
            return None, _error("picture must be an http(s) URL, or empty")

    if "logo_on_light" in data:
        value = data.get("logo_on_light")
        if not isinstance(value, bool):
            return None, _error("logo_on_light must be true or false")
        fields["logo_on_light"] = value
    return fields, None


def _clean_slug(value):
    if not isinstance(value, str) or not value.strip():
        return None, _error("slug is required")
    slug = value.strip().lower()
    if len(slug) > 50 or not SLUG_PATTERN.match(slug):
        return None, _error(
            "slug must be up to 50 lowercase letters, digits and single hyphens, "
            'e.g. "necc" or "longhorn-league"'
        )
    if slug in RESERVED_SLUGS:
        return None, _error(f'"{slug}" can\'t be used as a slug')
    if League.objects.filter(slug=slug).exists():
        return None, _error(f'There is already a league at /leagues/{slug}')
    return slug, None


@api_view(["GET", "POST"])
@firebase_auth_required(min_role="admin")
def leagues(request):
    """
    GET: every league, in navbar order, with how many divisions each has.

    POST: add a league at the end.
    {
        "slug": "necc",                  // Its page is /leagues/<slug>; fixed
        "title": "NECC",
        "full_name": "National ...",     // Optional
        "abbreviation": "NECC",          // Optional
        "description": "...",           // Optional
        "picture": "https://...",        // Optional logo URL
        "logo_on_light": false           // Optional
    }
    """
    if request.method == "POST":
        slug, error = _clean_slug(request.data.get("slug"))
        if error:
            return error
        fields, error = _clean_fields(request.data)
        if error:
            return error
        # After the last, even if deletes left gaps in the numbering
        last = League.objects.aggregate(last=Max("order"))["last"]
        league = League.objects.create(
            slug=slug, order=0 if last is None else last + 1, **fields
        )
        logger.info(f"Created league {league.slug}")
        return Response(
            {"league": serialize_league(league, 0)}, status=status.HTTP_201_CREATED
        )

    return Response({"leagues": _serialize_all()})


@api_view(["PATCH", "DELETE"])
@firebase_auth_required(min_role="admin")
def league_detail(request, league):
    """
    PATCH: change any of a league's fields but its slug. Fields left out are
    unchanged; "" or null clears an optional one.

    DELETE: delete a league with its divisions and their groups and brackets.
    Their competitions, events and matches are kept.
    """
    found = League.objects.filter(slug=league).first()
    if not found:
        return _error(f'League "{league}" not found', status.HTTP_404_NOT_FOUND)

    if request.method == "DELETE":
        found.delete()
        logger.info(f"Deleted league {league}")
        return Response({"message": f"Deleted league {found.title}"})

    if "slug" in request.data and request.data.get("slug") != found.slug:
        return _error("A league's slug can't be changed")
    fields, error = _clean_fields(request.data, found)
    if error:
        return error
    for field, value in fields.items():
        setattr(found, field, value)
    found.save()
    logger.info(f"Updated league {found.slug}")
    return Response(
        {"league": serialize_league(found, found.divisions.count())}
    )


@api_view(["PUT"])
@firebase_auth_required(min_role="admin")
def order_leagues(request):
    """
    Set the order leagues show in the navbar.
    {"slugs": ["necc", "pcl", ...]} // Every league, once
    """
    slugs = request.data.get("slugs")
    if not isinstance(slugs, list):
        return _error("slugs must be a list")
    current = set(League.objects.values_list("slug", flat=True))
    if len(set(slugs)) != len(slugs) or set(slugs) != current:
        return _error("slugs must list each league once")
    with transaction.atomic():
        for order, slug in enumerate(slugs):
            League.objects.filter(slug=slug).update(order=order)
    return Response({"leagues": _serialize_all()})
