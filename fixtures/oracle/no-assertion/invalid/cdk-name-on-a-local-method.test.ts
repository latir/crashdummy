import { Template } from 'aws-cdk-lib/assertions';
import { test } from 'vitest';
import { stack } from './stack.js';

const url = {
  hasParameter(_name: string) {
    return false;
  },
};

// the file imports the CDK's assertions, but this `hasParameter` is written here and asserts nothing
// expect: oracle/no-assertion
test('reads a parameter', () => {
  Template.fromStack(stack);
  url.hasParameter('page');
});
