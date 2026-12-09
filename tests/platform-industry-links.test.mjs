import test from 'node:test'
import assert from 'node:assert/strict'
import { industries, resolveIndustryKey } from '../src/platform-kit/src/platform/industries.ts'
import { companyJourney, expertGoals, fittingAppointments } from '../src/platform-kit/src/platform/industry-scenarios.ts'

test('embedded industry rejects inherited and malformed query keys', () => {
  for (const id of Object.keys(industries)) assert.equal(resolveIndustryKey(id),id)
  for (const query of ['industry=__proto__','industry=constructor','industry=toString','industry=hasOwnProperty','industry=','industry=missing']) {
    const key=resolveIndustryKey(new URLSearchParams(query).get('industry'))
    assert.equal(key,'coffee');assert.equal(industries[key].length,3)
  }
})

test('embedded showcases distinguish actual fittings, progress and selected interests', () => {
  const now = Date.parse('2026-12-05')
  const slot = { id: 'fitting', kind: 'slot', published: true, publishAt: null, data: { industry: 'fashion', appointmentType: 'fitting', startsAt: '2026-12-10' } }
  const other = { ...slot, id: 'meeting', data: { ...slot.data, industry: 'club' } }
  assert.deepEqual(fittingAppointments([other, slot], now).map(item => item.id), ['fitting'])
  const step = { id: 'welcome', kind: 'article', module: 'content', published: true, publishAt: null, data: { industry: 'company' } }
  const journey = companyJourney({ entities: [step], config: { modules: ['content'] }, progress: [{ userId: 'other', entityId: 'welcome' }], me: { id: 'guest' } }, now)
  assert.equal(journey.completed, 0)
  assert.equal(journey.next.id, 'welcome')
  assert.equal(expertGoals.find(goal => goal.id === 'goal:tools')?.title, 'Освоить инструменты')
})
