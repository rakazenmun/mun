def read(lines):
    out = []
    for line in lines:
        day, person, hours = line.split()
        out.append({"day": day, "person": person, "hours": float(hours)})
    return out


def total(entries):
    result = 0
    for entry in entries:
        result += entry["hours"]
    return result


def by_person(entries):
    result = {}
    for entry in entries:
        name = entry["person"]
        if name not in result:
            result[name] = 0
        result[name] += entry["hours"]
    return result


def summary(entries):
    lines = []
    people = by_person(entries)
    for name in sorted(people):
        lines.append(f"{name}: {people[name]}")
    lines.append(f"Total: {total(entries)}")
    return "\n".join(lines)
