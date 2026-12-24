import { test } from 'vitest';
import { url } from './subject.js';

// without the CDK's assertions module, `hasParameter` is an ordinary method
// expect: oracle/no-assertion
test('reads a parameter', () => {
  url.hasParameter('page');
});
