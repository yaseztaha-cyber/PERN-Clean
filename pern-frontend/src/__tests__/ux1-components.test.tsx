import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { PageIntro, ContinueTo, Def } from '../components/ux1/PageIntro';
import { I18nProvider } from '../lib/i18n';

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <I18nProvider>{ui}</I18nProvider>
    </MemoryRouter>,
  );
}

describe('UX1 components', () => {
  it('renders PageIntro question, detail and next links', () => {
    renderWithProviders(
      <PageIntro
        question="What is happening now?"
        detail="Start with the summary."
        next={[{ label: 'Open Explorer', to: '/explorer' }, { label: 'View alerts', to: '/alerts' }]}
      />,
    );

    expect(screen.getByText('What is happening now?')).toBeTruthy();
    expect(screen.getByText(/Start with the summary/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Explorer' }).getAttribute('href')).toBe('/explorer');
    expect(screen.getByRole('link', { name: 'View alerts' }).getAttribute('href')).toBe('/alerts');
  });

  it('renders ContinueTo links', () => {
    renderWithProviders(
      <ContinueTo steps={[{ label: 'Go to dashboard', to: '/' }]} />,
    );
    expect(screen.getByRole('link', { name: 'Go to dashboard' }).getAttribute('href')).toBe('/');
  });

  it('renders Def term', () => {
    renderWithProviders(<Def term="EHI">A score.</Def>);
    expect(screen.getByText('EHI')).toBeTruthy();
  });
});
