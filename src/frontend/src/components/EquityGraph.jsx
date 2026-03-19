import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useNavigate } from 'react-router-dom';

export const EquityGraph = ({ historyData, data, timeFrame = '1M', showLiabilities = false, onlyEquities = false, clickable = false }) => {
    const navigate = useNavigate();

    // Filter data based on onlyInvestments flag
    const filteredItems = onlyEquities
        ? data?.items?.filter(i => i.category === 'EQUITY') || []
        : data?.items || [];

    if (!historyData || historyData.length === 0) {
        return (
            <div className="flex items-center justify-center w-full h-full text-slate-400 text-sm">
                Awaiting historical data synchronization...
            </div>
        );
    }

    const timeSpanHours = historyData.length > 1
        ? (new Date(historyData[historyData.length - 1].date) - new Date(historyData[0].date)) / (1000 * 60 * 60)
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

    const activeData = historyData.map(h => ({
        date: new Date(h.date).getTime(),
        assets: h.assets !== undefined ? h.assets : h.close,
        liabilities: h.liabilities || 0
    }));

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

    let xDomain = ['dataMin', 'dataMax'];
    let intradayTicks = undefined;
    if (onlyEquities && timeFrame === '1D' && activeData.length > 0) {
        const lastDateObj = new Date(activeData[activeData.length - 1].date);
        const openTime = new Date(lastDateObj);
        openTime.setHours(9, 15, 0, 0);
        const closeTime = new Date(lastDateObj);
        closeTime.setHours(16, 15, 0, 0);
        xDomain = [openTime.getTime(), closeTime.getTime()];

        intradayTicks = [10, 11, 12, 13, 14, 15, 16].map(h => {
            const t = new Date(lastDateObj);
            t.setHours(h, 0, 0, 0);
            return t.getTime();
        });
    }

    const isCategoryScale = onlyEquities && timeFrame === '1W';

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
