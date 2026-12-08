import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  LifeBuoy,
  QrCode,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { StatusTag } from './ui/Primitives';
import { useFeedback } from './ui/ToastProvider';
import type { SupportTicketRecord } from '../shared/types';

const FAQ_ITEMS = [
  {
    q: 'How does single-use QR handover & return verification work?',
    a: 'Once a borrow request is accepted, meet at the designated general campus zone. The owner generates a single-use Handover QR code (valid for a limited window) and the borrower scans it or enters the 8-character fallback code. At return time, the borrower generates a Return QR code and the owner scans it to close the loop and update Trust Scores.',
  },
  {
    q: 'What if I cannot scan a camera QR code?',
    a: 'Every QR verification modal provides a unique 8-character alphanumeric fallback code. The authorized participant can type that code directly into the QR Verification dialog without needing camera access.',
  },
  {
    q: 'How is my student Trust Score calculated?',
    a: 'New verified students start at a 70/100 baseline. Your score updates dynamically across four transparent weights: 40% Return Reliability, 25% Peer Ratings, 20% Listing Accuracy, and 15% Platform Activity.',
  },
  {
    q: 'Are exact room numbers or private phone numbers ever shared?',
    a: 'No. CampusLoop uses general campus meeting zones (e.g., Main Library, Electronics Department) and keeps all coordination inside encrypted-at-rest platform messaging without exposing personal phone numbers or hostel rooms.',
  },
  {
    q: 'What should I do if an item is damaged or overdue?',
    a: 'Open the transaction in Activity Center and select "Raise Dispute" with condition remarks. Campus moderators review handover vs. return condition logs and resolve the case fairly.',
  },
];

export function SupportCenter() {
  const { pushToast } = useFeedback();
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [category, setCategory] = useState('borrowing_issue');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadTickets = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ tickets: SupportTicketRecord[] }>('/api/support/tickets');
      setTickets(res.tickets);
    } catch {
      // Ignore transient errors
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTickets();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiFetch('/api/support/tickets', {
        method: 'POST',
        body: { category, subject, message },
      });
      setSubject('');
      setMessage('');
      pushToast('Support ticket sent to campus administration.');
      await loadTickets();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not submit support ticket.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Help & Support Center</h1>
        <p className="text-sm text-slate-500 mt-1">
          CampusLoop guidelines, QR handover walkthroughs, FAQs, and direct administrator support tickets.
        </p>
      </div>

      {/* Campus Guidelines Cards */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="card-surface p-5 space-y-2">
          <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-900 flex items-center justify-center">
            <BookOpen className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-bold text-slate-900">Borrowing Guidelines</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Request items only for active coursework or exams, respect the owner’s max borrow days, and request an
            extension before the due date if lab evaluations run late.
          </p>
        </div>
        <div className="card-surface p-5 space-y-2">
          <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-800 flex items-center justify-center">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-bold text-slate-900">Listing Best Practices</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            List clear photos, mention included cables or manuals, choose accurate condition grades, and meet only in
            public campus zones.
          </p>
        </div>
        <div className="card-surface p-5 space-y-2">
          <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-800 flex items-center justify-center">
            <QrCode className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-bold text-slate-900">QR Verification Protocol</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Every handover and return uses a single-use cryptographic QR token. Inspect accessories together before
            confirming scan or fallback code.
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* FAQ Accordion */}
        <section className="lg:col-span-6 card-surface p-6 space-y-4 self-start">
          <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-indigo-800" />
            Frequently Asked Questions
          </h2>
          <div className="divide-y divide-slate-200">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className="py-3">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full flex items-center justify-between gap-3 text-left text-sm font-semibold text-slate-900 hover:text-indigo-900 min-h-[40px]"
                  >
                    <span>{item.q}</span>
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>
                  {isOpen && <p className="text-xs text-slate-600 leading-relaxed mt-2 pr-4">{item.a}</p>}
                </div>
              );
            })}
          </div>
        </section>

        {/* Contact Admin / Report Problem Form + Tickets */}
        <section className="lg:col-span-6 space-y-6">
          <form onSubmit={handleSubmit} className="card-surface p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <LifeBuoy className="w-4 h-4 text-teal-700" />
              Report a Problem / Contact Campus Administration
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="sup-cat" className="block text-xs font-medium text-slate-700 mb-1">
                  Topic
                </label>
                <select
                  id="sup-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="borrowing_issue">Borrowing / Handover Issue</option>
                  <option value="qr_verification">QR Verification Help</option>
                  <option value="account_verification">Student Verification Inquiry</option>
                  <option value="bug_report">Report Technical Bug</option>
                  <option value="general">General Campus Feedback</option>
                </select>
              </div>
              <div>
                <label htmlFor="sup-subject" className="block text-xs font-medium text-slate-700 mb-1">
                  Subject
                </label>
                <input
                  id="sup-subject"
                  required
                  minLength={4}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Short summary of your issue"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label htmlFor="sup-msg" className="block text-xs font-medium text-slate-700 mb-1">
                Details
              </label>
              <textarea
                id="sup-msg"
                rows={3}
                required
                minLength={10}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Include transaction code, resource title, or steps to reproduce..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2.5 text-xs font-semibold bg-indigo-900 text-white rounded-lg hover:bg-indigo-800 inline-flex items-center gap-1.5 min-h-[40px] disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? 'Submitting...' : 'Submit Support Request'}
            </button>
          </form>

          <div className="card-surface p-6 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Your Support Tickets ({tickets.length})</h3>
            {loading ? (
              <p className="text-xs text-slate-500">Loading tickets...</p>
            ) : tickets.length === 0 ? (
              <p className="text-xs text-slate-500">No support tickets submitted yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {tickets.map((tk) => (
                  <div key={tk.id} className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">{tk.subject}</span>
                      <StatusTag status={tk.status} />
                    </div>
                    <p className="text-xs text-slate-600">{tk.message}</p>
                    {tk.response && (
                      <p className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded p-2 mt-1">
                        Admin reply: {tk.response}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-400 tabular-nums">
                      {tk.category.replace(/_/g, ' ')} · {tk.createdAt.slice(0, 10)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
