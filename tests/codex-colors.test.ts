import assert from 'node:assert/strict';
import test from 'node:test';
import { applyProposal, validateProposal } from '../src/codex/proposal';
import { emptyScene, modeStyle } from '../src/core/scene';

test('Codex defaults to the current tool colors and resolves named colors in both drawing palettes', () => {
  for (const mode of ['professional', 'sketch'] as const) {
    const scene = emptyScene(mode);
    const styles = { rectangle: { ...modeStyle(mode), stroke: '#82316b', fill: '#f2e8ed' } };
    const proposal = validateProposal({
      summary: 'Add two steps', expectedRevision: 1,
      operations: [
        { type: 'add', element: { kind: 'rectangle', x: 20, y: 20, width: 120, height: 60, label: 'Review' } },
        { type: 'add', element: { kind: 'rectangle', x: 220, y: 20, width: 120, height: 60, stroke: 'blue', fill: 'blue' } },
        { type: 'add', element: { kind: 'rectangle', x: 420, y: 20, width: 120, height: 60, stroke: '#d22041', fill: 'transparent' } },
      ],
    }, { documentId: scene.id, revision: 1, elements: scene.elements, creationStyles: styles });
    const [inherited, label, blue, custom] = applyProposal(scene, proposal, 1).elements;
    assert.equal(inherited.style.stroke, '#82316b');
    assert.equal(inherited.style.fill, '#f2e8ed');
    assert.equal(label.style.stroke, '#82316b');
    assert.equal(blue.style.stroke, mode === 'professional' ? '#356078' : '#1971c2');
    assert.equal(blue.style.fill, mode === 'professional' ? '#e4edf1' : '#a5d8ff');
    assert.equal(custom.style.stroke, '#d22041');
    assert.equal(custom.style.fill, 'transparent');
  }
});
