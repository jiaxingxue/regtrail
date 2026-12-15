// Shared UI Kit building blocks for RegTrail frontends. Thin: logic lives in ../view/*.ts.
import React from 'react';
import { DynamicTable, EmptyState, Lozenge, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { NOT_LEGAL_ADVICE } from '../shared/constants';
import type { SectionView } from '../view/state';

export const Disclaimer = () => <Text size="small">{NOT_LEGAL_ADVICE}</Text>;

export const SyntheticBadge = ({ show }: { show: boolean }) =>
  show ? (
    <Lozenge appearance="new" isBold>
      Synthetic demo data
    </Lozenge>
  ) : null;

/**
 * Renders a section according to its state: spinner, empty, unavailable/error banner, or children.
 * In the degraded state it renders the banner AND the children (last known data).
 */
export function Section<T>({
  view,
  emptyText,
  children,
}: {
  view: SectionView<T>;
  emptyText: string;
  children: (data: T) => React.ReactNode;
}) {
  if (view.state === 'loading') return <Spinner label="Loading" />;
  if (view.state === 'unavailable')
    return (
      <SectionMessage appearance="warning" title="RegTrail gateway unavailable">
        <Text>{view.message ?? 'Try again shortly.'}</Text>
      </SectionMessage>
    );
  if (view.state === 'error')
    return (
      <SectionMessage appearance="error" title="Something went wrong">
        <Text>{view.message ?? 'Request failed.'}</Text>
      </SectionMessage>
    );
  if (view.state === 'empty' || view.data === null) return <EmptyState header={emptyText} />;
  return (
    <Stack space="space.100">
      {view.state === 'degraded' ? (
        <SectionMessage appearance="warning" title="Showing last known data">
          <Text>{view.message ?? ''}</Text>
        </SectionMessage>
      ) : null}
      {children(view.data)}
    </Stack>
  );
}

/** Small helper around DynamicTable with string/node cells. */
export function Table({
  columns,
  rows,
  caption,
  rowsPerPage,
}: {
  columns: string[];
  rows: { key: string; cells: React.ReactNode[] }[];
  caption?: string;
  rowsPerPage?: number;
}) {
  return (
    <DynamicTable
      {...(caption ? { caption } : {})}
      {...(rowsPerPage ? { rowsPerPage } : {})}
      head={{ cells: columns.map((c) => ({ key: c, content: c })) }}
      rows={rows.map((r) => ({
        key: r.key,
        cells: r.cells.map((content, i) => ({ key: `${r.key}-${i}`, content })),
      }))}
    />
  );
}

/** Error boundary so an unsupported chart never takes the page down (the table is always rendered too). */
export class ChartBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <Text size="small">Chart unavailable; see the table below.</Text> : this.props.children;
  }
}
