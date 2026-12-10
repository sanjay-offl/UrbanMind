'use client';

import { useRef, useState } from 'react';
import { ImagePlus, Mic, Send, Square, CheckCircle2, AlertCircle } from 'lucide-react';
import PageHeader from '@/components/layout/page-header';
import { getToken } from '@/lib/auth';

interface IntakeResponse {
  classification: {
    category: string;
    sector: string;
    language: string;
    translation: string;
    recommended_action: string;
  };
  provider: string;
  model: string;
  degraded: boolean;
  note: string | null;
}

interface SpeechRecognitionResultLike {
  0: { transcript: string };
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export default function CitizenSubmitPage() {
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<IntakeResponse | null>(null);
  const [error, setError] = useState('');

  async function startRecording() {
    setError('');
    const speechWindow = window as Window & {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRecognitionClass = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!SpeechRecognitionClass) {
      setError('Voice input is not supported in this browser. Type your grievance or try a supported browser.');
      return;
    }

    try {
      const recognition = new SpeechRecognitionClass();
      recognition.lang = navigator.language.startsWith('en') ? 'en-IN' : navigator.language;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setText((current) => current ? `${current}\n${transcript}` : transcript);
        }
      };
      recognition.onerror = (event) => {
        setError(event.error === 'not-allowed'
          ? 'Microphone access is blocked. Allow microphone access and try again.'
          : 'Voice transcription failed. Please try again or type your grievance.');
      };
      recognition.onend = () => setRecording(false);
      recognitionRef.current = recognition;
      recognition.start();
      setRecording(true);
    } catch {
      setRecording(false);
      setError('Could not start voice transcription. Check microphone permissions and try again.');
    }
  }

  function stopRecording() {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setRecording(false);
  }

  async function submitComplaint(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const form = new FormData();
      form.append('text', text);
      if (photo) form.append('photo', photo);
      const token = getToken();
      const response = await fetch('/api/intake/complaints', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: form,
      });
      const data = await response.json().catch(() => null) as {
        ok?: boolean;
        data?: IntakeResponse;
        error?: string;
        detail?: string;
      } | null;
      if (!response.ok) {
        throw new Error(data?.error || data?.detail || `Submission failed (HTTP ${response.status})`);
      }
      if (!data?.ok || !data.data?.classification) {
        throw new Error(data?.error || 'The server returned an invalid analysis response.');
      }
      setReceipt(data.data);
      setText('');
      setPhoto(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Citizen Grievance Intake"
        description="Submit your civic grievance in your own words, record a voice note in your native language, or attach a photo."
      />

      {receipt ? (
        <div className="civic-panel space-y-4 border-l-4 border-l-[#34A853]">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#137333]">
            <CheckCircle2 size={16} /> Analysis Complete
          </div>
          <h2 className="text-xl font-bold text-[#202124]">
            {receipt.classification.category}
          </h2>
          <p className="text-sm leading-relaxed text-[#202124]">
            {receipt.classification.translation}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#5F6368]">
            <span className="rounded bg-[#F8FAFC] px-2.5 py-1 border border-[#E8EAED]">Sector: {receipt.classification.sector}</span>
            <span className="rounded bg-[#F8FAFC] px-2.5 py-1 border border-[#E8EAED]">Language: {receipt.classification.language}</span>
            <span className="rounded bg-[#F8FAFC] px-2.5 py-1 border border-[#E8EAED]">Processor: {receipt.model}</span>
          </div>

          <p className="text-sm text-[#5F6368]">
            Recommended action: {receipt.classification.recommended_action}
          </p>

          {receipt.note && <p className="text-xs text-[#5F6368]">{receipt.note}</p>}

          <div className="pt-3">
            <button
              type="button"
              onClick={() => setReceipt(null)}
              className="btn-primary"
            >
              Analyze another grievance
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submitComplaint} className="civic-panel space-y-5">
          <div>
            <label htmlFor="complaint-text" className="block text-xs font-semibold uppercase tracking-wider text-[#5F6368] mb-1.5">
              Describe your issue or grievance
            </label>
            <textarea
              id="complaint-text"
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={10000}
              rows={6}
              placeholder="Tell us what is happening, where it is located, and how long it has been a problem (English, தமிழ், हिन्दी, etc.)..."
              className="w-full text-sm leading-relaxed"
            />
            {text && (
              <p className="mt-1.5 text-xs text-[#4285F4]">
                Review or edit the transcript before sending.
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {recording ? (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#EA4335] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#D93025]"
                >
                  <Square size={14} /> Stop recording
                </button>
              ) : (
                <button
                  type="button"
                  onClick={startRecording}
                  className="btn-secondary"
                >
                  <Mic size={15} className="text-[#4285F4]" />
                  Record voice note
                </button>
              )}
            </div>
          </div>

          <div className="border-t border-[#E8EAED] pt-4">
            <label className="block text-xs font-semibold uppercase tracking-wider text-[#5F6368] mb-1.5">
              Issue Photo (Optional)
            </label>
            <label
              htmlFor="issue-photo"
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#DADCE0] bg-[#F8FAFC] px-3.5 py-2 text-xs font-medium text-[#202124] hover:bg-[#F1F3F4]"
            >
              <ImagePlus size={16} className="text-[#5F6368]" />
              <span>{photo ? photo.name : 'Choose an issue photo'}</span>
            </label>
            <input
              id="issue-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(event) => setPhoto(event.target.files?.[0] ?? null)}
              className="hidden"
            />
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-xs font-medium text-[#C5221F]">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <div className="border-t border-[#E8EAED] pt-4">
            <button
              type="submit"
              disabled={submitting || (!text.trim() && !photo)}
              className="btn-primary"
            >
              <Send size={15} />
              {submitting ? 'Submitting to UrbanMind…' : 'Send grievance request'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
