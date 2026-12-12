import assert from 'node:assert/strict';
import test from 'node:test';
import { mainCarSources } from './maincar-request-fixture';
import { command, JourneyHarness } from './seven-module-journey-fixtures';

test('voiding a main-car draft removes it from the active lists and retains its history', {
  skip: process.env.NODE_ENV !== 'test',
}, async () => {
  const h = new JourneyHarness();
  try {
    await h.start();
    const offers = '/admin/luxury/maincar-offers';
    const { offer } = await mainCarSources(h);
    const first = await h.post(offers, { ...command(), ...offer });
    const published = await h.post(`${offers}/${first.id}/publish`, command(first.revision), h.reviewer);
    const draft = await h.post(offers, {
      ...command(published.revision), ...offer, previousVersionId: published.id,
    });
    const sourceBefore = await h.db.productVersion.findUniqueOrThrow({ where: { id: offer.productVersionId } });
    const filter = `?modelDefinitionId=${offer.modelDefinitionIds[0]}`;
    const detailPath = `${offers}/${draft.id}`;
    const voidPath = `${detailPath}/void`;

    const draftsBefore = await h.get(`${offers}${filter}&status=DRAFT`);
    assert.equal(draftsBefore.total, 1);
    assert.equal(draftsBefore.items[0].id, draft.id);
    await h.reject(voidPath, command(draft.revision), h.finance, 'FORBIDDEN');
    await h.reject(voidPath, command(draft.revision + 1), h.maker, 'REVISION_CONFLICT');
    assert.equal((await h.get(detailPath)).status, 'DRAFT');
    assert.equal((await h.reject(`${offers}/${published.id}/void`, command(published.revision), h.maker)).status, 409);

    const input = command(draft.revision);
    const voided = await h.post(voidPath, input);
    assert.equal(voided.id, draft.id);
    assert.equal(voided.status, 'VOIDED');
    assert.equal(voided.revision, draft.revision + 1);
    assert.deepEqual(await h.post(voidPath, input), voided);
    assert.equal((await h.reject(`${detailPath}/publish`, command(voided.revision), h.reviewer)).status, 409);

    const active = await h.get(`${offers}${filter}`);
    assert.equal(active.total, 1);
    assert.deepEqual(active.items.map((item: { id: string }) => item.id), [published.id]);
    const drafts = await h.get(`${offers}${filter}&status=DRAFT`);
    assert.equal(drafts.total, 0);
    assert.deepEqual(drafts.items, []);
    const history = await h.get(`${offers}${filter}&status=VOIDED`);
    assert.equal(history.total, 1);
    assert.deepEqual(history.items, [voided]);
    assert.deepEqual(await h.get(detailPath), voided);
    assert.equal((await h.get(`${offers}/${published.id}`)).status, 'PUBLISHED');
    assert.equal((await h.get(`${offers}/${published.id}/publish-checks`)).latest, true);
    await h.reject(offers, { ...command(voided.revision), ...offer, previousVersionId: voided.id }, h.maker, 'REVISION_CONFLICT');
    const nextDraft = await h.post(offers, {
      ...command(published.revision), ...offer, previousVersionId: published.id,
    });
    assert.equal(nextDraft.offerId, published.offerId);
    assert.equal(nextDraft.version, 3);
    assert.deepEqual(await h.db.productVersion.findUniqueOrThrow({ where: { id: offer.productVersionId } }), sourceBefore);
    assert.equal(await h.db.auditLog.count({ where: { actorId: h.maker.id, resourceType: 'maincar-offers', resourceId: draft.id, action: 'VOID' } }), 1);
    assert.equal(h.externalCalls + h.payment.providerCalls + h.esignCalls, 0);
  } finally {
    await h.close();
  }
});
