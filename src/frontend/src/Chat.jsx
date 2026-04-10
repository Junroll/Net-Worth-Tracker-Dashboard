import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Trash2, MessageSquare, Send, Plus, Sparkles, Bot, Pencil, Check, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import api, { deleteChatSession } from './lib/api';

export default function Chat() {
  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [inputStr, setInputStr] = useState("");
  const [editingSessionId, setEditingSessionId] = useState(null);
  const [editTitle, setEditTitle] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isStreaming]);

  useEffect(() => {
    // Fetch chat history
    api.get('/chat/sessions').then(res => {
      setSessions(res.data);
      if (res.data.length > 0) {
        loadSession(res.data[0].id);
      }
    }).catch(err => console.error("Error loading chat sessions:", err));
  }, []);

  const loadSession = async (id) => {
    setActiveSessionId(id);
    try {
      const res = await api.get(`/chat/sessions/${id}/messages`);
      setMessages(res.data);
    } catch (err) {
      console.error(err);
    }
  };

  const handleCreateSession = async () => {
    try {
      const res = await api.post('/chat/sessions', { title: 'New Conversation' });
      setSessions([res.data, ...sessions]);
      setActiveSessionId(res.data.id);
      setMessages([]);
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteSession = async (e, id) => {
    e.stopPropagation();
    try {
      await deleteChatSession(id);
      const newSessions = sessions.filter(s => s.id !== id);
      setSessions(newSessions);
      if (activeSessionId === id) {
        if (newSessions.length > 0) {
          loadSession(newSessions[0].id);
        } else {
          setActiveSessionId(null);
          setMessages([]);
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleRenameSession = async (e, id) => {
    e.stopPropagation();
    if (!editTitle.trim()) {
      setEditingSessionId(null);
      return;
    }
    try {
      const res = await api.patch(`/chat/sessions/${id}`, { title: editTitle });
      setSessions(sessions.map(s => s.id === id ? res.data : s));
      setEditingSessionId(null);
    } catch (err) {
      console.error(err);
    }
  };

  const startEditing = (e, sess) => {
    e.stopPropagation();
    setEditingSessionId(sess.id);
    setEditTitle(sess.title);
  };

  const submitMessage = async (e) => {
    e.preventDefault();
    if (!inputStr.trim() || isStreaming) return;
    
    const userMessage = inputStr;
    setInputStr("");
    setMessages(prev => [...prev, { role: "user", content: userMessage }]);
    setIsStreaming(true);

    try {
      // Reset height of textarea if it was auto-expanded
      if (e.target && e.target.querySelector('textarea')) {
        const ta = e.target.querySelector('textarea');
        ta.style.height = 'auto';
      }

      // Connect to the SSE endpoint
      const res = await fetch(`http://localhost:8000/api/chat/completions/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: activeSessionId, message: userMessage })
      });

      if (!res.ok) throw new Error("Streaming endpoint returned error");

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      
      let gotFirstChunk = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        
        const chunk = decoder.decode(value, { stream: true });
        // Typical SSE is "data: chunk\n\n"
        const lines = chunk.split("\n");
        let contentPiece = "";
        for (const line of lines) {
          if (line.startsWith("data: ")) {
            const raw = line.replace("data: ", "");
            try {
              const parsed = JSON.parse(raw);
              if (parsed.type === "tool_start") {
                setMessages(prev => [...prev, { role: "tool", content: parsed }]);
                gotFirstChunk = false; // ensure assistant bubble starts blank after tool
                continue;
              }
              if (parsed.message && parsed.message.content !== undefined) {
                contentPiece += parsed.message.content;
              }
            } catch (e) {
              // Ignore invalid JSON chunks
            }
          }
        }
        
        if (contentPiece) {
          if (!gotFirstChunk) {
            // Remove the hard isStreaming typing bubble ONLY when we have actual text
            setIsStreaming(false);
            setMessages(prev => [...prev, { role: "assistant", content: contentPiece }]);
            gotFirstChunk = true;
          } else {
            setMessages(prev => {
              const newMsg = [...prev];
              const lastIndex = newMsg.length - 1;
              newMsg[lastIndex] = {
                ...newMsg[lastIndex],
                content: newMsg[lastIndex].content + contentPiece
              };
              return newMsg;
            });
          }
        }
      }
    } catch (err) {
      console.error(err);
    } finally {
      if (!activeSessionId) {
        try {
          const sessionsRes = await api.get('/chat/sessions');
          setSessions(sessionsRes.data);
          if (sessionsRes.data && sessionsRes.data.length > 0) {
            setActiveSessionId(sessionsRes.data[0].id);
          }
        } catch (e) {
          console.error("Failed to fetch sessions after new message", e);
        }
      }
      setIsStreaming(false);
    }
  };

  const suggestedPrompts = [
    "What's my biggest expense?",
    "Calculate my debt payoff plan.",
    "Give me an overview of my current crypto holdings."
  ];

  return (
    <motion.div 
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className="w-full mt-[80px] md:mt-[96px] px-2 md:px-6 pb-6 relative z-10"
      style={{ height: 'calc(100vh - 120px)' }}
    >
      <div className="flex h-full gap-6">
        {/* Left Sidebar - Chat History */}
        <div className="w-1/4 rounded-3xl border border-[#392e4e] bg-[#060010]/80 backdrop-blur-xl shadow-2xl flex flex-col h-full overflow-hidden">
          <div className="p-4 border-b border-[#392e4e]">
            <button 
              onClick={handleCreateSession} 
              className="w-full flex items-center justify-center gap-2 bg-indigo-600/80 hover:bg-indigo-500 text-white p-3 rounded-xl border border-indigo-400/30 shadow-lg shadow-indigo-500/20 transition-all font-semibold"
            >
              <Plus className="w-5 h-5" />
              New Conversation
            </button>
          </div>
          
          <div className="flex-1 p-3 overflow-y-auto space-y-2 custom-scrollbar">
            <AnimatePresence>
              {sessions.map(sess => (
                <motion.div
                  key={sess.id}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  onClick={() => loadSession(sess.id)}
                  className={`group w-full flex items-center justify-between px-4 py-3 rounded-xl text-sm transition-all cursor-pointer border ${sess.id === activeSessionId ? 'bg-indigo-500/20 border-indigo-500/50 text-indigo-100' : 'bg-transparent border-transparent text-slate-400 hover:bg-slate-800/50 hover:text-slate-200 hover:border-slate-700'}`}
                >
                  <div className="flex items-center gap-3 truncate flex-1">
                    <MessageSquare className={`w-4 h-4 shrink-0 ${sess.id === activeSessionId ? 'text-indigo-400' : 'text-slate-500'}`} />
                    {editingSessionId === sess.id ? (
                      <input
                        autoFocus
                        className="bg-slate-900 border border-indigo-500/50 rounded px-2 py-1 w-full text-white focus:outline-none"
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
                  
                  <div className="flex items-center gap-1">
                    {editingSessionId === sess.id ? (
                      <>
                        <button 
                          onClick={(e) => handleRenameSession(e, sess.id)}
                          className="p-1 rounded hover:bg-green-500/20 text-green-400"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button 
                          onClick={(e) => { e.stopPropagation(); setEditingSessionId(null); }}
                          className="p-1 rounded hover:bg-rose-500/20 text-rose-400"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button 
                          onClick={(e) => startEditing(e, sess)}
                          className={`p-1.5 rounded-lg opacity-0 group-hover:opacity-100 transition-all hover:bg-indigo-500/20 hover:text-indigo-400 ${sess.id === activeSessionId ? 'text-indigo-300' : 'text-slate-500'}`}
                          title="Rename Chat"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button 
                          onClick={(e) => handleDeleteSession(e, sess.id)}
                          className={`p-1.5 rounded-lg opacity-0 group-hover:opacity-100 transition-all hover:bg-rose-500/20 hover:text-rose-400 ${sess.id === activeSessionId ? 'text-indigo-300' : 'text-slate-500'}`}
                          title="Delete Chat"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
            {sessions.length === 0 && (
              <div className="text-center text-slate-500 mt-10 text-sm">
                No chat history yet.
              </div>
            )}
          </div>
        </div>

        {/* Right Main Chat Interface */}
        <div className="flex-1 rounded-3xl border border-[#392e4e] bg-[#060010]/80 backdrop-blur-xl shadow-2xl flex flex-col h-full overflow-hidden relative">
          
          <div className="p-5 border-b border-[#392e4e] flex items-center gap-3 bg-slate-900/20">
            <div className="bg-indigo-500/20 p-2 rounded-xl border border-indigo-500/30">
               <Bot className="w-6 h-6 text-indigo-400" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white tracking-tight">Financial Assistant</h2>
              <div className="flex items-center gap-2">
                <p className="text-xs text-indigo-300 font-medium tracking-wide uppercase">gemma4 Powered</p>
                <div className="w-1 h-1 rounded-full bg-slate-600"></div>
                <p className="text-[10px] text-slate-500 italic">May sometimes provide inaccurate information</p>
              </div>
            </div>
          </div>

          <div className="flex-1 p-6 overflow-y-auto custom-scrollbar">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center opacity-50">
                <Sparkles className="w-16 h-16 text-indigo-500 mb-4" />
                <h3 className="text-xl font-medium text-slate-300">How can I help you today?</h3>
                <p className="text-slate-500 max-w-sm text-center mt-2">Ask me anything about your net worth, expenses, or financial strategy.</p>
              </div>
            ) : (
              <div className="space-y-6 pb-2">
                {messages.map((msg, idx) => (
                  <motion.div 
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    key={idx} 
                    className={`flex w-full ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {msg.role === 'tool' ? (
                      <div className="flex items-center gap-2 text-xs text-indigo-400 bg-indigo-500/10 px-3 py-1.5 rounded-full border border-indigo-500/20 italic">
                        <Sparkles className="w-3 h-3 text-indigo-400" />
                        {(() => {
                           if (typeof msg.content === 'object' && msg.content.type === 'tool_start') {
                               return `Analyzing via ${msg.content.tool_name}...`;
                           }
                           
                           // Historical parsing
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
                      <div className={`p-4 rounded-2xl max-w-[80%] leading-relaxed ${
                        msg.role === 'user' 
                          ? 'bg-indigo-600/90 text-white rounded-br-sm border border-indigo-500/50 shadow-lg' 
                          : 'bg-[#1e152f]/80 text-slate-200 rounded-tl-sm border border-[#392e4e] shadow-md'
                      }`}>
                        {msg.role === 'user' ? (
                          <div className="whitespace-pre-wrap">{msg.content}</div>
                        ) : (
                          <ReactMarkdown 
                            className="prose prose-invert prose-indigo max-w-none prose-sm sm:prose-base" 
                            remarkPlugins={[remarkGfm, remarkMath]}
                            rehypePlugins={[rehypeKatex]}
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
                    <div className="p-4 rounded-2xl max-w-[80%] bg-[#1e152f]/80 text-slate-400 rounded-tl-sm border border-[#392e4e] flex gap-1 items-center">
                      <span className="w-2 h-2 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '0ms' }} />
                      <span className="w-2 h-2 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '150ms' }} />
                      <span className="w-2 h-2 rounded-full bg-indigo-500 animate-bounce" style={{ animationDelay: '300ms' }} />
                    </div>
                  </motion.div>
                )}
                <div ref={bottomRef} className="h-4" />
              </div>
            )}
          </div>

          <div className="p-4 border-t border-[#392e4e] bg-[#0c0516]">
            {/* Suggested Prompts Array */}
            <div className="flex gap-2 mb-3 overflow-x-auto pb-1 scrollbar-hide">
              {suggestedPrompts.map((prompt, i) => (
                <button 
                  key={i}
                  type="button" 
                  className="whitespace-nowrap flex items-center gap-1.5 text-xs text-indigo-300/80 bg-indigo-500/10 px-3 py-1.5 rounded-full border border-indigo-500/20 hover:bg-indigo-500/20 hover:text-indigo-200 transition-colors"
                  onClick={() => setInputStr(prompt)}
                >
                  <Sparkles className="w-3 h-3" />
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
                    // Single line of JS for basic auto-expansion
                    e.target.style.height = 'auto';
                    e.target.style.height = e.target.scrollHeight + 'px';
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      submitMessage(e);
                    }
                  }}
                  className="w-full bg-[#1e152f]/60 border border-[#392e4e] text-slate-200 p-4 pr-14 rounded-2xl focus:outline-none focus:border-indigo-500/50 focus:bg-[#1e152f] transition-all shadow-inner placeholder:text-slate-500 resize-none max-h-48 custom-scrollbar"
                />
                <button 
                  type="submit" 
                  disabled={isStreaming || !inputStr.trim()}
                  className="absolute right-3 bottom-3 p-2 rounded-xl bg-indigo-600 text-white hover:bg-indigo-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed group"
                >
                  <Send className="w-5 h-5 group-hover:scale-110 transition-transform" />
                </button>
              </div>
            </form>
          </div>

        </div>
      </div>
    </motion.div>
  );
}