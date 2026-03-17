import { addLedgerItem, useMarketData } from 'lib/api';
import axios from 'axios';
import { renderHook, waitFor } from '@testing-library/react';

jest.mock('axios');

const mockAxiosInstance = {
  post: jest.fn(),
  get: jest.fn(),
};

axios.create.mockReturnValue(mockAxiosInstance);

describe('API Library (Unit)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('addLedgerItem', () => {
    it('triggers post payload to /ledger/ endpoint', async () => {
      const payload = { name: "Test Asset", value: 50 };
      const responsePayload = { id: 1, ...payload };
      
      mockAxiosInstance.post.mockResolvedValueOnce({ data: responsePayload });
      
      const result = await addLedgerItem(payload);
      
      expect(mockAxiosInstance.post).toHaveBeenCalledWith('/ledger/', payload);
      expect(result).toEqual(responsePayload);
    });
  });

  describe('useMarketData', () => {
    it('fetches market data and distribution on mount', async () => {
      const mockPortfolio = { data: { total_net_worth: 1000, items: [] } };
      const mockDist = { data: [{ label: 'Cash', val: 1000 }] };
      
      mockAxiosInstance.get.mockImplementation((url) => {
        if (url === '/market/portfolio-value') return Promise.resolve(mockPortfolio);
        if (url === '/market/distribution') return Promise.resolve(mockDist);
        return Promise.reject(new Error('not found'));
      });
      
      const { result } = renderHook(() => useMarketData());
      
      expect(result.current.loading).toBe(true);
      
      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });
      
      expect(result.current.data.total_net_worth).toBe(1000);
      expect(result.current.distribution).toEqual(mockDist.data);
      expect(typeof result.current.refresh).toBe('function');
    });
  });
});
