import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { WidgetComponent } from './widget.component.js';

// the generated Angular smoke test: its title is the whole claim, so it is not reported
describe('WidgetComponent', () => {
  it('should create', () => {
    const component = TestBed.createComponent(WidgetComponent).componentInstance;
    expect(component).toBeTruthy();
  });
});
