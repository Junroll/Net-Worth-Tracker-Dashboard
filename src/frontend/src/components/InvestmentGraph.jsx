import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { useNavigate } from 'react-router-dom';

export const InvestmentGraph = ({ data, timeFrame = '1M', showLiabilities = false, onlyInvestments = false, clickable = false }) => {
    const navigate = useNavigate();
    
    // Filter data based on onlyInvestments flag
    const filteredItems = onlyInvestments 
        ? data?.items?.filter(i => i.category === 'INVESTMENT') || []
        : data?.items || [];

    // Helper to get past date from timeframe
    const getStartDate = () => {
        const now = new Date();
        switch(timeFrame) {
            case '1W': return new Date(now.setDate(now.getDate() - 7));
            case '1M': return new Date(now.setMonth(now.getMonth() - 1));
            case '6M': return new Date(now.setMonth(now.getMonth() - 6));
            case 'YTD': return new Date(now.getFullYear(), 0, 1);
            case '1Y': return new Date(now.setFullYear(now.getFullYear() - 1));
            case '5Y': return new Date(now.setFullYear(now.getFullYear() - 5));
            case 'MAX': return new Date(now.setFullYear(now.getFullYear() - 10)); // Arbitrary 10y for MAX
            default: return new Date(now.setMonth(now.getMonth() - 1));
        }
    };

    const getMockDataCount = () => {
        switch(timeFrame) {
            case '1W': return 7;
            case '1M': return 30;
            case '6M': return 26; // Approx weeks
            case 'YTD': return 12; 
            case '1Y': return 12;
            case '5Y': return 20; // By quarter
            case 'MAX': return 40; // By quarter for 10y
            default: return 30;
        }
    };

    const generateHistory = () => {
        const startDate = getStartDate();
        const endDate = new Date();
        const count = getMockDataCount();
        const timeDiff = endDate.getTime() - startDate.getTime();
        const step = timeDiff / (count - 1 || 1);

        return Array.from({ length: count }).map((_, i) => {
            const pointDate = new Date(startDate.getTime() + (step * i));
            
            // Calculate sum up to this pointDate
            const validItems = filteredItems.filter(item => {
                const createdDate = new Date(item.created_at || endDate); // Fallback to now if no date
                return createdDate <= pointDate;
            });

            const assetsAtPoint = validItems.filter(i => !i.is_liability).reduce((acc, curr) => acc + curr.current_value, 0) || 0;
            const liabilitiesAtPoint = Math.abs(validItems.filter(i => i.is_liability).reduce((acc, curr) => acc + curr.current_value, 0) || 0);

            // Formatting name
            let name = '';
            if (['1W', '1M', '6M', 'YTD'].includes(timeFrame)) {
                name = pointDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
            } else if (['1Y'].includes(timeFrame)) {
                name = pointDate.toLocaleDateString(undefined, { month: 'short' });
            } else {
                name = pointDate.toLocaleDateString(undefined, { year: 'numeric', month: 'short' });
            }

            return {
                name: i === count - 1 ? 'Now' : name,
                assets: assetsAtPoint,
                liabilities: liabilitiesAtPoint,
            };
        });
    };

    const mockHistory = generateHistory();

    if (!data || !data.items || data.items.length === 0) {
        return (
            <div className="flex items-center justify-center w-full h-full text-slate-400">
                No active items found
            </div>
        );
    }

    return (
        <div
            className={`w-full h-full min-h-[12rem] pt-6 ${clickable ? 'cursor-pointer group' : ''}`}
            onClick={clickable ? () => navigate('/holdings/investments') : undefined}
            title={clickable ? 'View detailed investments' : undefined}
        >
            <ResponsiveContainer width="100%" height="100%">
                <LineChart data={mockHistory} margin={{ top: 40, right: 20, left: 10, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis
                        dataKey="name"
                        stroke="#64748b"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        interval="preserveStartEnd"
                        minTickGap={20}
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
                        formatter={(value, name) => [new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value), name === 'assets' ? 'Assets' : 'Liabilities']}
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
