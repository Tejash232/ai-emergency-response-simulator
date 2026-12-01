import { describe, expect, it } from 'vitest';
import { ambulanceIcon } from './mapIcons';

describe('ambulance map icon', () => {
  it('uses the existing ambulance SVG as a static, unrotated image', () => {
    const html = String(ambulanceIcon(4, '#2563eb').options.html);
    expect(html).toContain('/icons/ambulance.svg');
    expect(html).not.toMatch(/rotate\s*\(|transform\s*:/i);
  });
});
