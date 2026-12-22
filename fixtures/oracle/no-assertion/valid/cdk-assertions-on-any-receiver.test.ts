import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, test } from 'vitest';
import { addBucket } from './stack.js';

// the template can come straight from `fromStack(...)` or from a field
describe('bucket', () => {
  test('one bucket', () => {
    const stack = new Stack(new App(), 's');
    addBucket(stack);
    Template.fromStack(stack).resourceCountIs('AWS::S3::Bucket', 1);
  });

  test('through a field', () => {
    const ctx = { template: Template.fromStack(new Stack(new App(), 't')) };
    ctx.template.hasResource('AWS::S3::Bucket', {});
  });
});
