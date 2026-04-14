import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Send, Sparkles, Bot, MessageSquare, ChevronDown, Plus, Trash2, Pencil, Check, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { useChatSession } from '../shared/lib/useChatSession';
import { useSettings } from '../shared/lib/SettingsContext';

export default function CenterConsole() {
  const { settings } = useSettings();
  const {
    sessions,
    activeSessionId,
    messages,
    inputStr,
    setInputStr,
    isStreaming,
    editingSessionId,
    setEditingSessionId,
    editTitle,
    setEditTitle,
    bottomRef,
    loadSession,
    handleCreateSession,
    handleDeleteSession,
    handleRenameSession,
    startEditing,
    submitMessage,
    suggestedPrompts
  } = useChatSession();

  const [isSessionDropdownOpen, setIsSessionDropdownOpen] = useState(false);

  const activeSession = sessions.find(s => s.id === activeSessionId);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header with session dropdown */}
      <div className="p-4 border-b border-[#392e4e] flex items-center justify-between bg-slate-900/20 shrink-0">
        <div className="flex items-center gap-3">
          <div className="bg-indigo-500/20 p-1.5 rounded-lg border border-indigo-500/30">
            <Bot className="w-5 h-5 text-indigo-400" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white tracking-tight">Financial Assistant</h2>
            <div className="flex items-center gap-1.5">
              <p className="text-[10px] text-indigo-300 font-medium tracking-wide uppercase">gemma4</p>
              <div className="w-1 h-1 rounded-full bg-slate-600"></div>
              <p className="text-[9px] text-slate-500 italic">May be inaccurate</p>
            </div>
          </div>
        </div>

        {/* Session selector dropdown */}
        <div className="relative">
          <button
            onClick={() => setIsSessionDropdownOpen(!isSessionDropdownOpen)}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-800/50 border border-[#392e4e] text-xs text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <MessageSquare className="w-3 h-3" />
            <span className="truncate max-w-[120px]">{activeSession?.title || 'No session'}</span>
            <ChevronDown className={`w-3 h-3 transition-transform ${isSessionDropdownOpen ? 'rotate-180' : ''}`} />
          </button>

          <AnimatePresence>
            {isSessionDropdownOpen && (
              <motion.div
                initial={{ opacity: 0, y: -5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                className="absolute right-0 top-full mt-1 w-72 bg-[#0c0516] border border-[#392e4e] rounded-xl shadow-2xl z-50 overflow-hidden"
              >
                <div className="p-2 border-b border-[#392e4e]/50">
                  <button
                    onClick={() => { handleCreateSession(); setIsSessionDropdownOpen(false); }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-indigo-300 hover:bg-indigo-500/20 transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    New Conversation
                  </button>
                </div>
                <div className="max-h-60 overflow-y-auto custom-scrollbar">
                  {sessions.map(sess => (
                    <div
                      key={sess.id}
                      onClick={() => { loadSession(sess.id); setIsSessionDropdownOpen(false); }}
                      className={`group flex items-center justify-between px-3 py-2.5 text-xs cursor-pointer transition-colors ${sess.id === activeSessionId ? 'bg-indigo-500/15 text-indigo-200' : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'}`}
                    >
                      <div className="flex items-center gap-2 truncate flex-1">
                        <MessageSquare className="w-3 h-3 shrink-0" />
                        {editingSessionId === sess.id ? (
                          <input
                            autoFocus
                            className="bg-slate-900 border border-indigo-500/50 rounded px-1.5 py-0.5 w-full text-white text-xs focus:outline-none"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleRenameSession(e, sess.id);
                              if (e.key === 'Escape') setEditingSessionId(null);
                            }}
                            onClick={(e) => e.stopPropagation()}
                          />
                        ) : (
                          <span className="truncate">{sess.title}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {editingSessionId === sess.id ? (
                          <>
                            <button onClick={(e) => handleRenameSession(e, sess.id)} className="p-1 rounded hover:bg-green-500/20 text-green-400"><Check className="w-3 h-3" /></button>
                            <button onClick={(e) => { e.stopPropagation(); setEditingSessionId(null); }} className="p-1 rounded hover:bg-rose-500/20 text-rose-400"><X className="w-3 h-3" /></button>
                          </>
                        ) : (
                          <>
                            <button onClick={(e) => startEditing(e, sess)} className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-indigo-500/20 hover:text-indigo-400 transition-all"><Pencil className="w-3 h-3" /></button>
                            <button onClick={(e) => handleDeleteSession(e, sess.id)} className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-rose-500/20 hover:text-rose-400 transition-all"><Trash2 className="w-3 h-3" /></button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                  {sessions.length === 0 && (
                    <div className="text-center text-slate-500 py-4 text-xs">No sessions yet.</div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Message area */}
      <div className="flex-1 p-4 overflow-y-auto custom-scrollbar">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center opacity-50">
            <Sparkles className="w-12 h-12 text-indigo-500 mb-3" />
            <h3 className="text-lg font-medium text-slate-300">How can I help you today?</h3>
            <p className="text-slate-500 max-w-xs text-center mt-1 text-sm">Ask me anything about your net worth, expenses, or financial strategy.</p>
          </div>
        ) : (
          <div className="space-y-4 pb-2">
            {messages.map((msg, idx) => (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                key={idx}
                className={`flex w-full ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.role === 'tool' ? (
                  <div className="flex items-center gap-1.5 text-[10px] text-indigo-400 bg-indigo-500/10 px-2.5 py-1 rounded-full border border-indigo-500/20 italic">
                    <Sparkles className="w-2.5 h-2.5 text-indigo-400" />
                    {(() => {
                      if (typeof msg.content === 'object' && msg.content.type === 'tool_start') {
                        return `Analyzing via ${msg.content.tool_name}...`;
                      }
                      if (typeof msg.content === 'string') {
                        try {
                          const p = JSON.parse(msg.content);
                          if (p.tool_name) return `Executed tool: ${p.tool_name}`;
                        } catch (e) {}
                      }
                      return "System executed tool action";
                    })()}
                  </div>
                ) : (
                  <div className={`p-3 rounded-2xl max-w-[85%] leading-relaxed text-sm ${
                    msg.role === 'user'
                      ? 'bg-indigo-600/90 text-white rounded-br-sm border border-indigo-500/50 shadow-lg'
                      : 'bg-[#1e152f]/80 text-slate-200 rounded-tl-sm border border-[#392e4e] shadow-md'
                  }`}>
                    {msg.role === 'user' ? (
                      <div className="whitespace-pre-wrap">{msg.content}</div>
                    ) : (
                      <ReactMarkdown
                        className="prose prose-invert prose-indigo max-w-none prose-sm"
                        remarkPlugins={settings.enableLatex !== false ? [remarkGfm, remarkMath] : [remarkGfm]}
                        rehypePlugins={settings.enableLatex !== false ? [rehypeKatex] : []}
                      >
                        {msg.content}
                      </ReactMarkdown>
                    )}
                  </div>
                )}
              </motion.div>
            ))}

            {isStreaming && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex w-full justify-start">
                <div className="p-3 rounded-2xl max-w-[85%] bg-[#1e152f]/80 text-slate-400 rounded-tl-sm border border-[#392e4e] flex gap-1 items-center">
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '300ms' }} />
                </div>
              </motion.div>
            )}
            <div ref={bottomRef} className="h-3" />
          </div>
        )}
      </div>

      {/* Input area */}
      <div className="p-3 border-t border-[#392e4e] bg-[#0c0516] shrink-0">
        <div className="flex gap-1.5 mb-2 overflow-x-auto pb-1 scrollbar-hide">
          {suggestedPrompts.map((prompt, i) => (
            <button
              key={i}
              type="button"
              className="whitespace-nowrap flex items-center gap-1 text-[10px] text-indigo-300/80 bg-indigo-500/10 px-2 py-1 rounded-full border border-indigo-500/20 hover:bg-indigo-500/20 hover:text-indigo-200 transition-colors"
              onClick={() => setInputStr(prompt)}
            >
              <Sparkles className="w-2.5 h-2.5" />
              {prompt}
            </button>
          ))}
        </div>

        <form className="relative flex items-end gap-2" onSubmit={submitMessage}>
          <div className="relative flex-1">
            <textarea
              placeholder="Message the Financial Assistant..."
              value={inputStr}
              rows={1}
              onChange={e => {
                setInputStr(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = e.target.scrollHeight + 'px';
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submitMessage(e);
                }
              }}
              className="w-full bg-[#1e152f]/60 border border-[#392e4e] text-slate-200 p-3 pr-12 rounded-xl focus:outline-none focus:border-indigo-500/50 focus:bg-[#1e152f] transition-all shadow-inner placeholder:text-slate-500 resize-none max-h-32 custom-scrollbar text-sm"
            />
            <button
              type="submit"
              disabled={isStreaming || !inputStr.trim()}
              className="absolute right-2 bottom-2.5 p-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
