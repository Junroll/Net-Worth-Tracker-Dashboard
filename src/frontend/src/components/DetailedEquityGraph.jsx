import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { useMemo } from 'react';
import { generateTickerColor } from '../lib/utils';

export const DetailedEquityGraph = ({ holdings = [], focusedTicker = null, isDynamicSort = true, timeFrame = '1M', isEquity = true }) => {
    // Merge all tickers' histories into unified date-keyed data points
    const { chartData, metrics, finalPrices } = useMemo(() => {
        const dateMap = {};
        const metricsList = [];
        const finalPricesMap = {};

        holdings.forEach((holding, idx) => {
            const hid = holding.id || idx;
            metricsList.push({
                id: hid,
                ticker: holding.ticker,
                color: generateTickerColor(hid),
            });
            const history = holding.history || [];
            if (history.length > 0) {
                finalPricesMap[hid] = history[history.length - 1].close;
            } else {
                finalPricesMap[hid] = 0;
            }
            history.forEach(point => {
                if (!dateMap[point.date]) {
                    dateMap[point.date] = { date: new Date(point.date).getTime() };
                }
                dateMap[point.date][hid] = point.close;
            });
        });

        const sorted = Object.values(dateMap).sort((a, b) => a.date - b.date);
        return { chartData: sorted, metrics: metricsList, finalPrices: finalPricesMap };
    }, [holdings]);

    if (!chartData.length) {
        return (
            <div className="flex items-center justify-center w-full h-full text-slate-400">
                No history data available
            </div>
        );
    }

    const timeSpanHours = chartData.length > 1
        ? (new Date(chartData[chartData.length - 1].date) - new Date(chartData[0].date)) / (1000 * 60 * 60)
        : 0;
    const isIntraday = timeSpanHours <= 48; // Less than 2 days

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

    let xDomain = ['dataMin', 'dataMax'];
    let intradayTicks = undefined;
    if (isEquity && timeFrame === '1D' && chartData.length > 0) {
        const lastDateObj = new Date(chartData[chartData.length - 1].date);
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

    const isCategoryScale = isEquity && timeFrame === '1W';

    return (
        <div className="w-full h-full min-h-[18rem]">
            <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 20, right: 30, left: 10, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis
                        dataKey="date"
                        type={isCategoryScale ? "category" : "number"}
                        domain={xDomain}
                        scale={isCategoryScale ? "auto" : "time"}
                        stroke="#64748b"
                        fontSize={11}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={formatDate}
                        ticks={intradayTicks || getUniqueDayTicks(chartData)}
                        minTickGap={50}
                    />
                    <YAxis
                        stroke="#64748b"
                        fontSize={11}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => `$${v.toFixed(0)}`}
                        domain={[min => Math.max(0, min * 0.95), max => max * 1.05]}
                        width={55}
                    />
                    <Tooltip
                        itemSorter={(item) => isDynamicSort ? -item.value : -(finalPrices?.[item.name] || 0)}
                        contentStyle={{
                            backgroundColor: '#1a1a24',
                            border: '1px solid rgba(255,255,255,0.1)',
                            borderRadius: '8px',
                            fontSize: '12px',
                        }}
                        labelStyle={{ color: '#94a3b8' }}
                        labelFormatter={formatDate}
                        formatter={(value, name) => [
                            new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value),
                            name,
                        ]}
                    />
                    <Legend
                        wrapperStyle={{ fontSize: '12px', color: '#94a3b8', paddingTop: '8px' }}
                    />
                    {metrics.map(({ id, ticker, color }) => {
                        const isFocused = !focusedTicker || focusedTicker === id;
                        return (
                            <Line
                                key={id}
                                name={ticker}
                                type="monotone"
                                dataKey={id}
                                stroke={color}
                                strokeWidth={focusedTicker === id ? 3 : 2}
                                dot={false}
                                activeDot={isFocused ? { r: 5, fill: color, stroke: '#1a1a24', strokeWidth: 2 } : false}
                                opacity={isFocused ? 1 : 0.15}
                                style={{ transition: 'opacity 0.3s ease, stroke-width 0.3s ease' }}
                                connectNulls={true}
                            />
                        );
                    })}
                </LineChart>
            </ResponsiveContainer>
        </div>
    );
};
