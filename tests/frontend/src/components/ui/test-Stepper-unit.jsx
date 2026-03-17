import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import Stepper, { Step } from 'components/ui/Stepper';

describe('Stepper (Unit)', () => {
  it('renders initial step content', () => {
    render(
      <Stepper initialStep={1}>
        <Step>Step 1 Content</Step>
        <Step>Step 2 Content</Step>
      </Stepper>
    );
    expect(screen.getByText('Step 1 Content')).toBeInTheDocument();
  });

  it('progresses to next step if validation passes', async () => {
    const mockValidate = jest.fn().mockResolvedValue(true);
    render(
      <Stepper initialStep={1} onValidateStep={mockValidate}>
        <Step>Step 1 Content</Step>
        <Step>Step 2 Content</Step>
      </Stepper>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    });

    await waitFor(() => {
      expect(mockValidate).toHaveBeenCalledWith(1);
      expect(screen.getByText('Step 2 Content')).toBeInTheDocument();
    });
  });

  it('blocks progression if validation fails', async () => {
    const mockValidate = jest.fn().mockResolvedValue(false);
    render(
      <Stepper initialStep={1} onValidateStep={mockValidate}>
        <Step>Step 1 Content</Step>
        <Step>Step 2 Content</Step>
      </Stepper>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    });

    await waitFor(() => {
      expect(mockValidate).toHaveBeenCalledWith(1);
    });

    expect(screen.getByText('Step 1 Content')).toBeInTheDocument();
    expect(screen.queryByText('Step 2 Content')).not.toBeInTheDocument();
  });

  it('triggers onFinalStepCompleted on final step', async () => {
    const mockFinal = jest.fn();
    render(
      <Stepper initialStep={1} onFinalStepCompleted={mockFinal}>
        <Step>Only Step Content</Step>
      </Stepper>
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /complete/i }));
    });

    await waitFor(() => {
      expect(mockFinal).toHaveBeenCalled();
    });
  });
});
