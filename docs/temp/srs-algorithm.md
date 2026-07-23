# SRS Algorithm Decision

**Updated:** 2026-07-23

> **Scope:** Spaced repetition is **out of MVP scope** — deferred to a later stage (see `docs/mvp/srs.md` §1 "Out of scope", `docs/mvp/considerations.md` T-8). This note is therefore a later/target-stage concern; SM-2 is **not** an MVP DD task.

## Decision

The full/target product uses **FSRS** as the spaced repetition algorithm.
The **first review release** uses **SM-2** (simpler, well-documented, sufficient for an initial review rollout).

## Why FSRS for target

FSRS tracks three memory parameters per card: stability (how long the memory holds), difficulty (how hard this card is for this user), and retrievability (probability of recall right now). It produces more accurate review schedules than SM-2, especially over time and across users with different memory profiles.

## Why SM-2 first

SM-2 requires only 3 fields per card (`interval`, `easiness_factor`, `repetitions`) and the scheduling logic is a single straightforward formula. Implementation is fast and the algorithm is battle-tested. Good enough for early users; FSRS can be introduced once the core review loop is validated.

## Architecture constraint

The scheduling algorithm must be isolated behind an interface — the review UI and card data model must not depend on algorithm internals. This allows migrating from SM-2 to FSRS without touching the UI layer or requiring a destructive schema migration.

FSRS adds fields on top of SM-2 fields; SM-2 fields can be kept and extended when migrating.

## What needs to be addressed in target DD

- Define the scheduler interface (input: card + rating; output: next review date + updated card state)
- Define the full card schema including all FSRS fields
- Define migration path from SM-2 state to FSRS state

## What needs to be addressed when the review stage is first built

- Choose SM-2 implementation (library or hand-rolled)
- Define card schema for SM-2 fields with forward compatibility in mind (leave room for FSRS fields)
- Confirm that the scheduler interface from target DD is implemented as a swappable module
