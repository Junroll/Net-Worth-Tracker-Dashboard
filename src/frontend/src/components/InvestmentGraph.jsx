import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';

export const InvestmentGraph = ({ data }) => {
    // Using mock historical data since our FastAPI endpoint only returns current value for now
    // Real implementation would fetch historical timeseries from Finnhub 
    const mockHistory = [
        { name: 'Jan', value: data.total_net_worth * 0.8 },
        { name: 'Feb', value: data.total_net_worth * 0.85 },
        { name: 'Mar', value: data.total_net_worth * 0.9 },
        { name: 'Apr', value: data.total_net_worth * 0.88 },
        { name: 'May', value: data.total_net_worth * 0.95 },
        { name: 'Jun', value: data.total_net_worth },
    ];

    if (!data || !data.items || data.items.length === 0) {
        return (
            <div className="flex items-center justify-center w-full h-full text-slate-400">
                No active investments found
            </div>
        );
    }

    return (
        <div className="w-full h-full min-h-[12rem] pt-4">
            <ResponsiveContainer width="100%" height="100%">
                <LineChart data={mockHistory}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis
                        dataKey="name"
                        stroke="#64748b"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                    />
                    <YAxis
                        stroke="#64748b"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(value) => `$${(value / 1000).toFixed(0)}k`}
                        width={60}
                    />
                    <Tooltip
                        formatter={(value) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value)}
                        contentStyle={{ backgroundColor: '#1a1a24', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px' }}
                        itemStyle={{ color: '#10b981' }}
                    />
                    <Line
                        type="monotone"
                        dataKey="value"
                        stroke="#10b981"
                        strokeWidth={3}
                        dot={false}
                        activeDot={{ r: 6, fill: '#10b981', stroke: '#1a1a24', strokeWidth: 2 }}
                    />
                </LineChart>
            </ResponsiveContainer>
        </div>
    );
};
