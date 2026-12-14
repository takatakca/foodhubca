import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Faq } from '../app/legal/prose';

describe('public accessibility source contracts', () => {
  it('hides the decorative legal FAQ chevron from assistive technology', () => {
    const html = renderToStaticMarkup(createElement(Faq, { q: 'Question', children: 'Answer' }));
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('>›</span>Question');
  });
});
