import React from 'react';
import { Bell, User, LogOut } from 'lucide-react';

export default function DemoBank() {
  return (
    <div className="min-h-screen bg-[#f3f4f6] text-black font-sans">
      {/* Header */}
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-6 h-20 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-2xl font-bold tracking-tight">MockBank</span>
            <div className="w-4 h-4 bg-red-600 rounded-sm transform rotate-45"></div>
          </div>
          <div className="flex items-center gap-8 text-sm">
            <button className="flex flex-col items-center gap-1 hover:text-red-600 transition-colors relative">
              <Bell className="w-5 h-5" />
              <span>Notifications</span>
              <span className="absolute -top-1 right-2 bg-red-600 text-white text-[10px] font-bold px-1.5 rounded-full">3</span>
            </button>
            <button className="flex flex-col items-center gap-1 hover:text-red-600 transition-colors">
              <User className="w-5 h-5" />
              <span>Jane Doe</span>
            </button>
            <button className="px-4 py-2 border border-gray-300 rounded-full hover:bg-gray-50 transition-colors">
              Sign out
            </button>
          </div>
        </div>
        
        {/* Sub-nav */}
        <div className="max-w-7xl mx-auto px-6 flex gap-8 text-sm font-medium py-3 border-t border-gray-100">
          <button className="text-gray-500 hover:text-black">Overview</button>
          <button className="text-black font-bold relative after:absolute after:-bottom-3 after:left-1/2 after:-translate-x-1/2 after:w-4 after:h-0.5 after:bg-red-600">Accounts</button>
          <button className="text-gray-500 hover:text-black">Transfer and pay</button>
          <button className="text-gray-500 hover:text-black">Security settings</button>
          <button className="text-gray-500 hover:text-black">Support</button>
        </div>
      </header>
      
      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-6 py-8">
        <div className="flex items-center gap-2 text-xs font-semibold italic text-blue-900 mb-8 opacity-80">
          <span className="font-bold border border-blue-900 px-1 rounded-sm">FDIC</span>
          FDIC-Insured - Backed by the full faith and credit of the U.S. Government
        </div>
        
        <h1 className="text-3xl font-light mb-8">Accounts</h1>
        
        <div className="flex flex-col md:flex-row gap-6 items-start">
          {/* Account List */}
          <div className="flex-1 w-full space-y-4">
            <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 flex items-center relative overflow-hidden group hover:shadow-md transition-shadow cursor-pointer">
              <div className="absolute left-0 top-0 bottom-0 w-2 bg-red-600 opactiy-80 group-hover:bg-red-500 transition-colors" />
              <div className="flex-1 pl-4">
                <div className="flex items-center gap-2 mb-2">
                  <h2 className="text-xl font-bold underline decoration-2 decoration-transparent hover:decoration-black cursor-pointer uppercase tracking-tight">HIGH YIELD SAVINGS</h2>
                </div>
                <div className="text-gray-500 text-sm flex items-center gap-2">
                  Advantage Savings ...8392 <LogOut className="w-3 h-3 text-gray-400" /> <span className="hover:underline cursor-pointer">Show account number</span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-red-600 text-sm font-semibold mb-1 hover:underline cursor-pointer">More options ⋮</div>
                <div className="flex items-end justify-end gap-2">
                  <span className="text-sm text-gray-500 mb-1">Available balance ⓘ</span>
                  <span id="total-balance" className="text-3xl font-bold text-black">$5,020.05</span>
                </div>
              </div>
            </div>
            
            <p className="font-bold text-sm mt-8">You asked. We listened. Say hello to multiple accounts.</p>
          </div>
          
          {/* Sidebar Area */}
          <div className="w-full md:w-80 bg-[#1e1e1e] rounded-xl text-white p-6 shadow-lg">
            <h3 className="font-bold text-center mb-2">Total balance (all accounts)</h3>
            <div className="text-3xl font-bold text-center">$5,020.05</div>
          </div>
        </div>
      </main>
    </div>
  );
}
