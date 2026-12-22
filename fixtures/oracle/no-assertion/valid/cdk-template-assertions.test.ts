import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { test } from 'vitest';
import { SiteStack } from './stack.js';

// the CDK's Template methods fail the test when the template does not match
const template = Template.fromStack(new SiteStack(new App(), 'site'));

test('creates one private bucket', () => {
  template.resourceCountIs('AWS::S3::Bucket', 1);
  template.hasResourceProperties('AWS::S3::Bucket', {
    PublicAccessBlockConfiguration: { BlockPublicAcls: true },
  });
});

test('keeps the table on delete', () => {
  template.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Retain' });
});
