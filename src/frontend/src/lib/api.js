import { useState, useEffect } from 'react';
import axios from 'axios';

const api = axios.create({
    baseURL: 'http://localhost:8000/api',
});

export const useMarketData = () => {
    const [data, setData] = useState({ total_net_worth: 0, assets: [] });
    const [distribution, setDistribution] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const fetchData = async () => {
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

        fetchData();
    }, []);

    return { data, distribution, loading };
};
