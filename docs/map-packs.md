# The map pack format

A map pack is a UTF-8 JSON file whose name ends in `.lamca-pack.json`. Lamca makes one with
**File → Share This Map as a Map Pack**. You can also write one by hand or with a script.

```json
{
  "format": "lamca-map-pack",
  "formatVersion": 2,
  "name": "Physics basics",
  "exportedAt": "2026-12-14T18:00:00.000Z",
  "skills": [
    { "id": "skill-1", "name": "Math" },
    { "id": "skill-2", "name": "Physics" }
  ],
  "subjects": [
    { "id": "subject-1", "skillId": "skill-1", "name": "Algebra" },
    { "id": "subject-2", "skillId": "skill-1", "name": "Calculus" },
    { "id": "subject-3", "skillId": "skill-2", "name": "Mechanics" }
  ],
  "resources": [
    {
      "id": "resource-1",
      "subjectId": "subject-1",
      "name": "Algebra workbook",
      "targetMinutes": 600,
      "links": [{ "title": "Lesson videos", "url": "https://example.org/algebra" }],
      "checklist": ["Chapter 1", "Chapter 2"]
    },
    { "id": "resource-2", "subjectId": "subject-2", "name": "Calculus course" },
    { "id": "resource-3", "subjectId": "subject-3", "name": "Mechanics lectures" },
    { "id": "resource-4", "skillId": "skill-2", "name": "Physics problem book" }
  ],
  "learnFirst": [
    { "first": "subject-1", "then": "subject-2" },
    { "first": "subject-2", "then": "subject-3" }
  ]
}
```

## Fields

| Field | What it holds |
| --- | --- |
| `format` | Always `"lamca-map-pack"`. |
| `formatVersion` | `2`. Lamca 0.4 and newer also open format `1` packs. Lamca refuses packs from a newer format and asks you to update. |
| `name` | The map's name. If you already have a map with that name, Lamca adds a number, like "Physics basics (2)". |
| `skills` | Each Skill's `id` and `name`. A pack needs at least one Skill. |
| `subjects` | Each Subject's `id`, `name` and the `skillId` it belongs to. |
| `resources` | Each Resource's `id`, `name`, and where it sits: the `subjectId` of its Subject, or the `skillId` of its Skill when it has no Subject (Subjects are optional). Optional: `targetMinutes` (a time goal), `links` (`title` and `url`), `checklist` (a list of item texts) and `notes`. |
| `learnFirst` | Learn-first links: learn `first` before `then`. Both are ids from the lists above, and can be a Skill, Subject or Resource. |

Ids can be any text, but each must be used only once in the file. They only connect the entries
of the file to each other: Lamca gives every topic a new id when it imports the pack.

## What Lamca checks

A pack comes from someone else, so Lamca trusts nothing in it. When it imports a pack, Lamca:

- skips entries with a missing name, a repeated id, or a parent that isn't in the pack,
- keeps only web links that start with `http://` or `https://`,
- drops learn-first links that would make a loop, join a topic to itself or to a topic inside it,
- caps names at 200 characters and limits how many entries a pack can hold.

The import window tells you how many entries it skipped. Everything in an imported map starts
as not done, with no study time.
