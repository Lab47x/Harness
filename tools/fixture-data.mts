// Narrow values at the simulated HTTP, VM and browser boundaries. An absent
// field must fail its assertion instead of being accepted as an empty value.
import assert from 'node:assert/strict'

export function record(value: unknown): Record<string, unknown> {
  assert(isRecord(value), 'Expected an object from the fixture')
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function stringField(value: unknown): string {
  assert(typeof value === 'string', 'Expected a string field')
  return value
}

export function required<T>(value: T | null | undefined): T {
  assert(value != null, 'Missing expected fixture value')
  return value
}
