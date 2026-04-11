import { useState, useEffect, useRef } from 'react';
import api, { deleteChatSession } from './api';

const suggestedPrompts = [
  "What's my biggest expense?",
  "Calculate my debt payoff plan.",
  "Give me an overview of my current crypto holdings."
];

export function useChatSession() {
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
        const lines = chunk.split("\n");
        let contentPiece = "";
        for (const line of lines) {
          if (line.startsWith("data: ")) {
            const raw = line.replace("data: ", "");
            try {
              const parsed = JSON.parse(raw);
              if (parsed.type === "tool_start") {
                setMessages(prev => [...prev, { role: "tool", content: parsed }]);
                gotFirstChunk = false;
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

  return {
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
  };
}
