import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AddItemModal } from 'components/ui/AddItemModal';

describe('AddItemModal (Unit)', () => {
  const defaultProps = {
    isOpen: true,
    onClose: jest.fn(),
    onSuccess: jest.fn()
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders modal when isOpen is true', () => {
    render(<AddItemModal {...defaultProps} />);
    expect(screen.getByText('What are you adding?')).toBeInTheDocument();
  });

  it('does not render when isOpen is false', () => {
    render(<AddItemModal {...defaultProps} isOpen={false} />);
    expect(screen.queryByText('What are you adding?')).not.toBeInTheDocument();
  });

  describe('Step 1: Base Type Selection', () => {
    it('blocks progression if no type is selected', async () => {
      render(<AddItemModal {...defaultProps} />);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /continue/i }));
      });

      await waitFor(() => {
        expect(screen.getByText('Please select a type.')).toBeInTheDocument();
      });

      expect(screen.getByText('What are you adding?')).toBeInTheDocument();
    });

    it('clears error upon selecting Asset', async () => {
      render(<AddItemModal {...defaultProps} />);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /continue/i }));
      });

      await waitFor(() => {
        expect(screen.getByText('Please select a type.')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByText('Asset').closest('button'));
      });

      await waitFor(() => {
        expect(screen.queryByText('Please select a type.')).not.toBeInTheDocument();
      });
    });
  });

  describe('Step 2: Category Selection', () => {
    const proceedToStep2 = async () => {
      render(<AddItemModal {...defaultProps} />);
      await act(async () => {
        fireEvent.click(screen.getByText('Asset').closest('button'));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /continue/i }));
      });
    };

    it('renders category select based on baseType', async () => {
      await proceedToStep2();
      // findBy has built-in retry — more reliable with AnimatePresence
      const combobox = await screen.findByRole('combobox', {}, { timeout: 3000 });
      expect(combobox).toBeInTheDocument();
    });

    it('blocks progression if category is empty', async () => {
      await proceedToStep2();
      await screen.findByRole('combobox', {}, { timeout: 3000 });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /continue/i }));
      });

      await waitFor(() => {
        expect(screen.getByText('Please select a category.')).toBeInTheDocument();
      });
    });
  });

  describe('Step 3: Details & Edge Cases', () => {
    const proceedToStep3 = async (categoryValue) => {
      render(<AddItemModal {...defaultProps} />);

      // Step 1 -> Asset
      await act(async () => {
        fireEvent.click(screen.getByText('Asset').closest('button'));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /continue/i }));
      });

      // Step 2 -> select category
      const combobox = await screen.findByRole('combobox', {}, { timeout: 3000 });
      await act(async () => {
        fireEvent.change(combobox, { target: { value: categoryValue } });
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /continue/i }));
      });
    };

    it('validates common required fields (name, value)', async () => {
      await proceedToStep3('VEHICLE');

      // Wait for "Complete" button which only appears on the final step
      const completeBtn = await screen.findByRole('button', { name: /complete/i }, { timeout: 3000 });
      await act(async () => {
        fireEvent.click(completeBtn);
      });

      await waitFor(() => {
        expect(screen.getByText('Name is required.')).toBeInTheDocument();
        expect(screen.getByText('Valid amount is required.')).toBeInTheDocument();
      });
    });

    it('ensures changing baseType resets category', async () => {
      render(<AddItemModal {...defaultProps} />);

      // Step 1 -> Asset -> proceed -> select a category -> go back to step 1
      await act(async () => {
        fireEvent.click(screen.getByText('Asset').closest('button'));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /continue/i }));
      });
      const combobox = await screen.findByRole('combobox', {}, { timeout: 3000 });
      await act(async () => {
        fireEvent.change(combobox, { target: { value: 'VEHICLE' } });
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /back/i }));
      });

      // Switch to Liability -> proceed
      await waitFor(() => expect(screen.getByText('What are you adding?')).toBeInTheDocument());
      await act(async () => {
        fireEvent.click(screen.getByText('Liability').closest('button'));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /continue/i }));
      });

      // Liability schema should be present, asset category should be gone, value reset
      const newCombobox = await screen.findByRole('combobox', {}, { timeout: 3000 });
      expect(newCombobox.value).toBe('');
      expect(screen.getByRole('option', { name: 'Mortgage' })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'Checking Account' })).not.toBeInTheDocument();
    });
  });
});
