import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

export const formatCurrency = (value) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    value || 0
  );

/**
 * Generate a visually distinct color for a given index using golden angle HSL distribution.
 * Scales to unlimited holdings without collision.
 */
export const generateTickerColor = (index) => {
  const hue = (index * 137.508) % 360;
  return `hsl(${hue}, 70%, 60%)`;
};

/**
 * Format a date string (YYYY-MM-DD or ISO) as a localized date string without time zone shifts.
 */
export const formatLocalDate = (dateString) => {
  if (!dateString) return 'N/A';
  
  // Extract just the YYYY-MM-DD portion
  const localDateOnly = dateString.split('T')[0];
  
  const parts = localDateOnly.split('-');
  if (parts.length === 3) {
    const [year, month, day] = parts;
    // Months are 0-indexed in JS
    return new Date(year, month - 1, day).toLocaleDateString();
  }
  
  return new Date(dateString).toLocaleDateString();
};

// Financial dates use the New York calendar, independent of the browser's UTC offset.
export function financialToday() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}
