import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';

const COLORS = ['#6366f1', '#14b8a6', '#f43f5e', '#f59e0b', '#8b5cf6'];

export const WealthDistributionChart = ({ data, showLabels = false }) => {
    if (!data || data.length === 0) {
        return (
            <div className="flex items-center justify-center w-full h-full text-slate-400">
                No data available
            </div>
        );
    }

    const renderCustomizedLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, name }) => {
        const RADIAN = Math.PI / 180;
        const radius = outerRadius * 1.25;
        const x = cx + radius * Math.cos(-midAngle * RADIAN);
        const y = cy + radius * Math.sin(-midAngle * RADIAN);

        return (
            <text x={x} y={y} fill="#94a3b8" fontSize={11} textAnchor={x > cx ? 'start' : 'end'} dominantBaseline="central">
                {name.replace('_', ' ')}
            </text>
        );
    };

    return (
        <div className="w-full h-full min-h-[12rem]">
            <ResponsiveContainer width="100%" height="100%">
                <PieChart margin={{ top: 20, right: 30, bottom: 20, left: 30 }}>
                    <Pie
                        data={data}
                        cx="50%"
                        cy="50%"
                        innerRadius={45}
                        outerRadius={65}
                        paddingAngle={5}
                        dataKey="value"
                        stroke="none"
                        label={showLabels ? renderCustomizedLabel : false}
                        labelLine={showLabels ? { stroke: '#475569', strokeWidth: 1 } : false}
                    >
                        {data.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                    </Pie>
                    <Tooltip
                        formatter={(value) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value)}
                        contentStyle={{ backgroundColor: '#1a1a24', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px' }}
                        itemStyle={{ color: '#e2e8f0' }}
                    />
                </PieChart>
            </ResponsiveContainer>
        </div>
    );
};
