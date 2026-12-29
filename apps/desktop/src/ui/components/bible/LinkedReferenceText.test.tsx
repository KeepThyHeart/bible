import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const previewVerseInPrimary = vi.fn();
vi.mock('../../stores/crossStoreBridge', () => ({ previewVerseInPrimary: (...a: unknown[]) => previewVerseInPrimary(...a) }));
vi.mock('../../contexts/useI18n', () => ({ useI18n: () => ({ t: (k: string) => k }) }));

import { SectionHeadingBlock, PrefaceLinkedText, prefaceHasLinks } from './SectionHeading';
import { linkReferencesInHeading } from './LinkedReferenceText';

beforeEach(() => previewVerseInPrimary.mockClear());

describe('references in headings and prefaces (task 0286 round 6.2)', () => {
  it('links every reference of a translator heading, en dashes included', () => {
    const html = linkReferencesInHeading('(Genesis 22:1\u201310; Romans 5:6\u201311)');
    expect(html).toContain('href="#verse-1022001-1022010"');
    expect(html).toContain('href="#verse-45005006-45005011"');
    expect(html).toContain('>Genesis 22:1\u201310<');
  });

  it('leaves a heading without a reference alone', () => {
    expect(linkReferencesInHeading('The Beatitudes')).toBeNull();
    expect(linkReferencesInHeading('Psalm of David, 3:00 prayer')).toBeNull();
  });

  it('renders links that preview the verse on click, and keep the heading text as plain text', async () => {
    render(<SectionHeadingBlock text="(Genesis 22:1&ndash;10; Romans 5:6)" />);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(screen.getByTestId('linked-reference-text').textContent).toContain('Genesis');
    await userEvent.click(links[1]);
    expect(previewVerseInPrimary).toHaveBeenCalledWith(45005006);
  });

  it('a plain heading is still a plain div', () => {
    render(<SectionHeadingBlock text="The Beatitudes" />);
    expect(screen.queryByTestId('linked-reference-text')).toBeNull();
    expect(screen.getByText('The Beatitudes')).toBeInTheDocument();
  });

  it('links a literal verse 0 preface and reports when there is nothing to link', () => {
    expect(prefaceHasLinks('See Psalm 51:1-2 for the story')).toBe(true);
    expect(prefaceHasLinks('A Psalm of David')).toBe(false);
    render(<PrefaceLinkedText html="See Psalm 51:1-2" />);
    expect(screen.getByRole('link')).toHaveAttribute('href', '#verse-19051001-19051002');
  });
});
