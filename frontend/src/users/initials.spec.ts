import { describe, expect, it } from 'vitest';
import { initials } from './initials.ts';

describe('initials', () => {
  it('takes the first letters of the first and last name', () => {
    expect(initials('Karim Hossain')).toBe('KH');
    expect(initials('Nila Rani Das')).toBe('ND');
  });

  it('uses one letter for a single name and ignores extra spaces', () => {
    expect(initials('  admin ')).toBe('A');
  });
});
