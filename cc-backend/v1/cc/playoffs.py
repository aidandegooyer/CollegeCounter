"""Single-elimination playoff brackets (models.PlayoffBracket) and their shape."""

MAX_ROUNDS = 10
MAX_SLOTS = 64  # In one round


def clean_round_sizes(value):
    """Returns (round_sizes, error message)."""
    if (
        not isinstance(value, list)
        or not 1 <= len(value) <= MAX_ROUNDS
        or any(
            isinstance(n, bool) or not isinstance(n, int) or not 1 <= n <= MAX_SLOTS
            for n in value
        )
    ):
        return None, (
            f"round_sizes must list 1 to {MAX_ROUNDS} rounds, each with 1 to "
            f"{MAX_SLOTS} matches"
        )
    return value, None


def slot_fits(round_sizes, round_number, position):
    return (
        isinstance(round_number, int)
        and isinstance(position, int)
        and not isinstance(round_number, bool)
        and not isinstance(position, bool)
        and 1 <= round_number <= len(round_sizes)
        and 1 <= position <= round_sizes[round_number - 1]
    )


def round_name(round_sizes, round_number):
    """Counting back from the last round: Final, Semifinals, Quarterfinals, then "Round N"."""
    from_end = len(round_sizes) - round_number
    return {0: "Final", 1: "Semifinals", 2: "Quarterfinals"}.get(
        from_end, f"Round {round_number}"
    )


def _team(team):
    return {"id": str(team.id), "name": team.name, "picture": team.picture}


def serialize_match(match):
    return {
        "id": str(match.id),
        "date": match.date.isoformat(),
        "status": match.status,
        "team1": _team(match.team1),
        "team2": _team(match.team2),
        "score_team1": match.score_team1,
        "score_team2": match.score_team2,
        "winner_id": str(match.winner_id) if match.winner_id else None,
        "competition_name": match.competition.name if match.competition else None,
    }


def serialize_bracket(bracket):
    """
    The bracket's shape and its filled slots:
    {id, name, rounds, round_sizes, round_names, slots: [...]}, where each
    slot is {round, position, match, bye_team} with one of the last two set.
    Slots not listed are TBD.
    """
    sizes = bracket.round_sizes
    rounds = len(sizes)
    slots = bracket.slots.select_related(
        "match__team1", "match__team2", "match__competition", "bye_team"
    )
    return {
        "id": str(bracket.id),
        "name": bracket.name,
        "rounds": rounds,
        "round_sizes": sizes,
        "round_names": [round_name(sizes, r) for r in range(1, rounds + 1)],
        "slots": [
            {
                "round": slot.round,
                "position": slot.position,
                "match": serialize_match(slot.match) if slot.match else None,
                "bye_team": _team(slot.bye_team) if slot.bye_team else None,
            }
            for slot in slots
            # A slot whose match or team was deleted is empty again, and one
            # from an older bracket shape that no longer fits is left out
            if (slot.match or slot.bye_team)
            and slot_fits(sizes, slot.round, slot.position)
        ],
    }
