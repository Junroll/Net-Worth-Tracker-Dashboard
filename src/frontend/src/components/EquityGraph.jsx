import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useNavigate } from 'react-router-dom';
import { useMemo } from 'react';

export const EquityGraph = ({ historyData, data, timeFrame = '1M', showLiabilities = false, onlyEquities = false, clickable = false, isEquity = true }) => {
    const navigate = useNavigate();

    // Filter data based on onlyInvestments flag
    const filteredItems = onlyEquities
        ? data?.items?.filter(i => i.category === 'EQUITY') || []
        : data?.items || [];

    const activeData = useMemo(() => (historyData || []).map(h => ({
        date: new Date(h.date).getTime(),
        assets: h.assets !== undefined ? h.assets : h.close,
        liabilities: h.liabilities || 0
    })), [historyData]);

    const timeSpanHours = activeData.length > 1
        ? (activeData[activeData.length - 1].date - activeData[0].date) / (1000 * 60 * 60)
        : 0;
    const isIntraday = timeSpanHours <= 48;

    const formatDate = (dateStr) => {
        const d = new Date(dateStr);
        if (isIntraday) {
            return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
        }
        if (timeSpanHours > 8760) {
            return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });
        }
        return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    };

    const getUniqueDayTicks = (data) => {
        if (!data || data.length === 0 || isIntraday || timeSpanHours > 168) return undefined;
        const ticks = [];
        const seenDays = new Set();
        data.forEach(d => {
            const dateObj = new Date(d.date);
            const dayStr = dateObj.toLocaleDateString();
            if (!seenDays.has(dayStr)) {
                seenDays.add(dayStr);
                ticks.push(d.date);
            }
        });
        return ticks;
    };

    const xDomain = useMemo(() => {
        if (!isEquity && timeFrame === '1D' && activeData.length > 0) {
            const end = activeData[activeData.length - 1].date;
            return [end - 24 * 60 * 60 * 1000, end];
        }
        if (isEquity && timeFrame === '1D' && activeData.length > 0) {
            const lastDateObj = new Date(activeData[activeData.length - 1].date);
            const openTime = new Date(lastDateObj);
            openTime.setHours(9, 15, 0, 0);
            const closeTime = new Date(lastDateObj);
            closeTime.setHours(16, 15, 0, 0);
            return [openTime.getTime(), closeTime.getTime()];
        }
        return ['dataMin', 'dataMax'];
    }, [isEquity, timeFrame, activeData]);

    const intradayTicks = useMemo(() => {
        if (!isEquity && timeFrame === '1D' && activeData.length > 0) {
            const end = activeData[activeData.length - 1].date;
            const start = end - 24 * 60 * 60 * 1000;
            const ticks = [];
            for (let i = 0; i <= 6; i++) {
                ticks.push(start + i * (4 * 60 * 60 * 1000));
            }
            return ticks;
        }
        if (isEquity && timeFrame === '1D' && activeData.length > 0) {
            const lastDateObj = new Date(activeData[activeData.length - 1].date);
            return [10, 11, 12, 13, 14, 15, 16].map(h => {
                const t = new Date(lastDateObj);
                t.setHours(h, 0, 0, 0);
                return t.getTime();
            });
        }
        return undefined;
    }, [isEquity, timeFrame, activeData]);

    const isCategoryScale = onlyEquities && timeFrame === '1W';

    if (!historyData || historyData.length === 0) {
        return (
            <div className="flex items-center justify-center w-full h-full text-slate-400 text-sm">
                Awaiting historical data synchronization...
            </div>
        );
    }

    return (
        <div
            className={`w-full h-full min-h-[12rem] pt-6 ${clickable ? 'cursor-pointer group' : ''}`}
            onClick={clickable ? () => navigate('/holdings/equities') : undefined}
            title={clickable ? 'View detailed equities' : undefined}
        >
            <ResponsiveContainer width="100%" height="100%">
                <LineChart data={activeData} margin={{ top: 40, right: 20, left: 10, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis
                        dataKey="date"
                        type={isCategoryScale ? "category" : "number"}
                        domain={xDomain}
                        scale={isCategoryScale ? "auto" : "time"}
                        stroke="#64748b"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={formatDate}
                        ticks={intradayTicks || getUniqueDayTicks(activeData)}
                        minTickGap={50}
                    />
                    <YAxis
                        stroke="#64748b"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(value) => `$${(value / 1000).toFixed(0)}k`}
                        domain={['dataMin', 'dataMax']}
                        width={60}
                    />
                    <Tooltip
                        labelFormatter={formatDate}
                        formatter={(value, name) => [
                            new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value),
                            name === 'assets' ? (showLiabilities ? 'Assets' : 'Equities') : 'Liabilities'
                        ]}
                        contentStyle={{ backgroundColor: '#1a1a24', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px' }}
                        labelStyle={{ color: '#94a3b8' }}
                    />
                    <Line
                        type="monotone"
                        dataKey="assets"
                        stroke="#10b981"
                        strokeWidth={3}
                        dot={false}
                        activeDot={{ r: 6, fill: '#10b981', stroke: '#1a1a24', strokeWidth: 2 }}
                    />
                    {showLiabilities && (
                        <Line
                            type="monotone"
                            dataKey="liabilities"
                            stroke="#f43f5e"
                            strokeWidth={3}
                            dot={false}
                            activeDot={{ r: 6, fill: '#f43f5e', stroke: '#1a1a24', strokeWidth: 2 }}
                        />
                    )}
                </LineChart>
            </ResponsiveContainer>
        </div>
    );
};
