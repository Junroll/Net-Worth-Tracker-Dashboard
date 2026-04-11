import { useState, useEffect } from 'react';
import axios from 'axios';

const api = axios.create({
    baseURL: (import.meta.env.VITE_API_URL || 'http://localhost:8000') + '/api',
});

export const addLedgerItem = async (payload) => {
    const res = await api.post('/ledger/', payload);
    return res.data;
};

export const updateLedgerItem = async (id, payload) => {
    const res = await api.put(`/ledger/${id}`, payload);
    return res.data;
};

export const deleteLedgerItem = async (id) => {
    const res = await api.delete(`/ledger/${id}`);
    return res.data;
};

export const deleteAllLedgerItems = async () => {
    const res = await api.delete('/ledger/all');
    return res.data;
};

// === Transactions API ===
export const addTransaction = async (payload) => {
    const res = await api.post('/transactions/', payload);
    return res.data;
};

export const getTransactions = async (ledgerId) => {
    const res = await api.get(`/transactions/${ledgerId}`);
    return res.data;
};

export const deleteTransaction = async (id) => {
    const res = await api.delete(`/transactions/${id}`);
    return res.data;
};

// === Alerts API ===
export const getAlerts = async (limit = 10) => {
    const res = await api.get(`/alerts/?limit=${limit}`);
    return res.data;
};

export const markAlertRead = async (id) => {
    const res = await api.patch(`/alerts/${id}`);
    return res.data;
};

export const dismissAlert = async (id) => {
    const res = await api.delete(`/alerts/${id}`);
    return res.data;
};

// === Tasks API ===
export const getTasks = async (upcoming = true, limit = 10) => {
    const res = await api.get(`/tasks/?upcoming=${upcoming}&limit=${limit}`);
    return res.data;
};

export const createTask = async (payload) => {
    const res = await api.post('/tasks/', payload);
    return res.data;
};

export const updateTask = async (id, payload) => {
    const res = await api.patch(`/tasks/${id}`, payload);
    return res.data;
};

export const deleteTask = async (id) => {
    const res = await api.delete(`/tasks/${id}`);
    return res.data;
};

export const useMarketData = () => {
    const [data, setData] = useState({ total_net_worth: 0, items: [] });
    const [distribution, setDistribution] = useState([]);
    const [loading, setLoading] = useState(true);

    const fetchData = async () => {
        setLoading(true);
        try {
            const [portfolioRes, distRes] = await Promise.all([
                api.get('/market/portfolio-value'),
                api.get('/market/distribution')
            ]);
            setData(portfolioRes.data);
            setDistribution(distRes.data);
        } catch (error) {
            console.error("Error fetching market data:", error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, []);

    return { data, distribution, loading, refresh: fetchData };
};

export const getEquitiesHistory = async (timeframe = '1M') => {
    const res = await api.get('/market/equities/history', { params: { timeframe } });
    return res.data;
};

export const getTotalEquityHistory = async (timeframe = '1M') => {
    const res = await api.get('/market/equities/total-history', { params: { timeframe } });
    return res.data;
};

export const getCryptoHistory = async (timeframe = '1M') => {
    const res = await api.get('/market/crypto/history', { params: { timeframe } });
    return res.data;
};

export const getTotalCryptoHistory = async (timeframe = '1M') => {
    const res = await api.get('/market/crypto/total-history', { params: { timeframe } });
    return res.data;
};

export const getTotalCashHistory = async (timeframe = '1M') => {
    const res = await api.get('/market/cash/total-history', { params: { timeframe } });
    return res.data;
};

export const getGoals = async () => {
    const res = await api.get('/goals/');
    return res.data;
};

export const getAccounts = async () => {
    const res = await api.get('/accounts/');
    return res.data;
};

export const createAccount = async (payload) => {
    const res = await api.post('/accounts/', payload);
    return res.data;
};

export const updateAccount = async (id, payload) => {
    const res = await api.put(`/accounts/${id}`, payload);
    return res.data;
};

export const deleteAccount = async (id) => {
    const res = await api.delete(`/accounts/${id}`);
    return res.data;
};

export const useAccounts = () => {
    const [accounts, setAccounts] = useState([]);
    const [loading, setLoading] = useState(true);

    const fetchAccounts = async () => {
        setLoading(true);
        try {
            const res = await api.get('/accounts/');
            setAccounts(res.data);
        } catch (error) {
            console.error("Error fetching accounts:", error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchAccounts();
    }, []);

    return { accounts, loading, refreshAccounts: fetchAccounts };
};

export const deleteChatSession = async (id) => {
    const res = await api.delete(`/chat/sessions/${id}`);
    return res.data;
};

export default api;
