import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as diagrams from '../src/core/mermaid';
import { emptyScene } from '../src/core/scene';

test('A Mermaid flowchart opens as native linked objects with named labels and both arrowheads', () => {
  assert.equal(typeof Reflect.get(diagrams, 'editableFlowchart'), 'function', 'Flowcharts must be editable after import');
  const source = 'flowchart LR\nA([Intake]) -->|Review| B{Ready?}\nB <--> C[Queue]';
  const scene = diagrams.editableFlowchart(source, emptyScene(), { x: 30, y: 50 });
  assert.ok(scene);
  const shapes = scene.elements.filter((element) => ['ellipse', 'diamond', 'rectangle'].includes(element.kind));
  assert.deepEqual(shapes.map((element) => element.kind), ['ellipse', 'diamond', 'rectangle']);
  assert.ok(shapes[0].x < shapes[1].x && shapes[1].x < shapes[2].x);
  const connectors = scene.elements.filter((element) => element.kind === 'arrow');
  assert.equal(connectors[0].startBinding?.elementId, shapes[0].id);
  assert.equal(connectors[0].endBinding?.elementId, shapes[1].id);
  assert.equal(connectors[1].style.startHead, 'triangle');
  assert.equal(connectors[1].style.endHead, 'triangle');
  assert.ok(scene.elements.some((element) => element.text === 'Review' && element.containerId === connectors[0].id));
});
