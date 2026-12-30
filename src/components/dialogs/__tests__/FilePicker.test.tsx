import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FilePicker from '../FilePicker';

afterEach(cleanup);

const files = [
  { name: 'x/a.mkv', size: 100 },
  { name: 'x/b.nfo', size: 1 },
];

describe('FilePicker', () => {
  it('fetches nothing until asked, then tells which files are left out', async () => {
    const load = vi.fn().mockResolvedValue({ files });
    const onChange = vi.fn();
    render(<FilePicker source="s" load={load} onChange={onChange} />);
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(await screen.findByLabelText(/b\.nfo/));
    expect(onChange).toHaveBeenLastCalledWith({ filesUnwanted: [1], fileCount: 2 });
    fireEvent.click(screen.getByLabelText(/b\.nfo/));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('says why there is no list, and can be asked again', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('no way')).mockResolvedValue({ files });
    render(<FilePicker source="s" load={load} onChange={() => {}} />);
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('no way'));
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByLabelText(/a\.mkv/)).toBeTruthy();
  });
});
