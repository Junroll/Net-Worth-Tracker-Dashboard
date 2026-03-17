import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AddItemModal } from 'components/ui/AddItemModal';
import { addLedgerItem } from 'lib/api';

jest.mock('lib/api', () => ({
  addLedgerItem: jest.fn()
}));

describe('AddItemModal (Integration)', () => {
  const defaultProps = {
    isOpen: true,
    onClose: jest.fn(),
    onSuccess: jest.fn()
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('completes the full flow and invokes onSuccess on successful submission', async () => {
    addLedgerItem.mockResolvedValueOnce({ id: 1, name: 'Test Car' });
    render(<AddItemModal {...defaultProps} />);

    // Step 1: select Asset
    await act(async () => {
      fireEvent.click(screen.getByText('Asset').closest('button'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    });

    // Step 2: select Vehicle category
    const combobox = await screen.findByRole('combobox', {}, { timeout: 3000 });
    await act(async () => {
      fireEvent.change(combobox, { target: { value: 'VEHICLE' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    });

    // Step 3: fill in details
    const completeBtn = await screen.findByRole('button', { name: /complete/i }, { timeout: 3000 });

    const nameInput = screen.getByPlaceholderText(/e\.g\., Chase Checking/i);
    const valueInput = screen.getByPlaceholderText('0.00');

    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Test Car' } });
      fireEvent.change(valueInput, { target: { value: '15000' } });
    });

    await act(async () => {
      fireEvent.click(completeBtn);
    });

    await waitFor(() => {
      expect(addLedgerItem).toHaveBeenCalled();
      expect(defaultProps.onSuccess).toHaveBeenCalled();
    });
  });

  it('handles backend 400 errors gracefully and displays message in UI', async () => {
    const errorMsg = 'Invalid category provided by server.';
    addLedgerItem.mockRejectedValueOnce({
      response: { data: { detail: errorMsg } }
    });

    render(<AddItemModal {...defaultProps} />);

    // Step 1 -> Asset
    await act(async () => {
      fireEvent.click(screen.getByText('Asset').closest('button'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    });

    // Step 2 -> Cash Checking
    const combobox = await screen.findByRole('combobox', {}, { timeout: 3000 });
    await act(async () => {
      fireEvent.change(combobox, { target: { value: 'CASH_CHECKING' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    });

    // Step 3 -> fill minimum fields
    const completeBtn = await screen.findByRole('button', { name: /complete/i }, { timeout: 3000 });
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText(/e\.g\., Chase Checking/i), { target: { value: 'Bad Bank' } });
      fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '100' } });
    });

    await act(async () => {
      fireEvent.click(completeBtn);
    });

    await waitFor(() => {
      expect(addLedgerItem).toHaveBeenCalled();
      expect(defaultProps.onSuccess).not.toHaveBeenCalled();
      // The api error should be surfaced in the modal's error banner
      expect(screen.getByText(errorMsg)).toBeInTheDocument();
    }, { timeout: 3000 });
  });
});
