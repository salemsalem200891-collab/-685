import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import ReactDOM from 'react-dom/client';
import { GoogleGenAI, Modality, LiveSession, Blob, Chat } from '@google/genai';

// --- Helper Functions for Audio & Video ---
function decode(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
): Promise<AudioBuffer> {
  const sampleRate = 24000;
  const numChannels = 1;
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);
  const channelData = buffer.getChannelData(0);
  for (let i = 0; i < frameCount; i++) {
    channelData[i] = dataInt16[i] / 32768.0;
  }
  return buffer;
}

function encode(bytes: Uint8Array) {
    let binary = '';
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

function createBlob(data: Float32Array): Blob {
  const l = data.length;
  const int16 = new Int16Array(l);
  for (let i = 0; i < l; i++) {
    int16[i] = data[i] * 32768;
  }
  return {
    data: encode(new Uint8Array(int16.buffer)),
    mimeType: 'audio/pcm;rate=16000',
  };
}

async function blobToBase64(blob: globalThis.Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            if (typeof reader.result === 'string') {
                // Remove the data:image/jpeg;base64, prefix
                resolve(reader.result.split(',')[1]);
            } else {
                reject(new Error("Failed to convert blob to base64 string."));
            }
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

// --- Data Interfaces ---
interface ChatMessage {
    id: number;
    text: string;
    sender: 'user' | 'salou';
    audioPlayed?: boolean; // To track if Salou's text message has been read aloud
}

interface Section {
    id: string;
    name: string;
    icon: string;
}

interface Donor {
  id: number;
  name: string;
  phone: string;
  amount: number;
  meals: number;
}

interface Item {
  id: number;
  title: string;
  region: string;
  beneficiary: string;
  details: string;
  date: string;
  donors?: Donor[]; // Only for 'etaam' section
}

// Dummy Data (to simulate backend for now)
const DUMMY_ITEMS: { [sectionId: string]: Item[] } = {
  'etaam': [
    { id: 1, title: 'حالة إطعام أسر محتاجة', region: 'القاهرة', beneficiary: 'عائلة محمد', details: 'توفير وجبات ساخنة لعائلة مكونة من 5 أفراد', date: '2024-07-20', donors: [
      { id: 101, name: 'أحمد علي', phone: '01012345678', amount: 500.00, meals: 20 },
      { id: 102, name: 'فاطمة محمد', phone: '01198765432', amount: 250.00, meals: 10 },
    ]},
    { id: 2, title: 'إفطار صائم لـ 100 شخص', region: 'الجيزة', beneficiary: 'مسجد النور', details: 'توفير 100 وجبة إفطار جماعي للمسجد', date: '2024-07-22', donors: []},
  ],
  'sadaka': [
    { id: 1, title: 'صدقة مالية لعلاج مريض', region: 'المنصورة', beneficiary: 'السيدة زينب', details: 'المساهمة في تكاليف علاج السيدة زينب من مرض مزمن', date: '2024-07-19'},
    { id: 2, title: 'كفالة يتيم', region: 'أسيوط', beneficiary: 'اليتيم يوسف', details: 'كفالة شهرية ليتيم حتى يبلغ سن الرشد', date: '2024-07-21'},
  ],
  'madaris': [
    { id: 1, title: 'تجهيز فصل دراسي', region: 'الإسكندرية', beneficiary: 'مدرسة الأمل الابتدائية', details: 'تجهيز فصل دراسي جديد بالمقاعد والأدوات', date: '2024-07-18'},
  ],
  'adwiya': [
    { id: 1, title: 'دواء لمريض قلب', region: 'سوهاج', beneficiary: 'الحاج إبراهيم', details: 'توفير أدوية شهرية لمريض قلب مسن', date: '2024-07-23'},
  ],
  'amaliat': [
    { id: 1, title: 'عملية جراحية مستعجلة', region: 'قنا', beneficiary: 'الطفلة سارة', details: 'تكاليف عملية الزائدة الدودية للطفلة سارة', date: '2024-07-24'},
  ],
  'ramadan': [
    { id: 1, title: 'شنط رمضان للعائلات', region: 'الفيوم', beneficiary: 'عدة أسر', details: 'توزيع 50 شنطة رمضانية تحتوي على مواد غذائية أساسية', date: '2025-02-15'},
  ],
  'zabhia': [
    { id: 1, title: 'أضحية عيد الأضحى', region: 'بني سويف', beneficiary: 'الفقراء والمساكين', details: 'شراء وتوزيع لحوم الأضاحي على المحتاجين', date: '2025-06-01'},
  ],
  'araes': [
    { id: 1, title: 'تجهيز عروس يتيمة', region: 'الشرقية', beneficiary: 'العروسة مريم', details: 'المساهمة في تجهيز منزل الزوجية لمريم', date: '2024-08-10'},
  ],
  'sadaka_garia': [
    { id: 1, title: 'حفر بئر مياه', region: 'الواحات', beneficiary: 'قرية نائية', details: 'حفر بئر لتوفير مياه شرب نظيفة لقرية محرومة', date: '2024-09-01'},
  ],
  'masharee': [
    { id: 1, title: 'بناء مركز خيري', region: 'أسوان', beneficiary: 'المجتمع المحلي', details: 'بناء مركز لتقديم الخدمات الطبية والتعليمية', date: '2024-10-01'},
  ],
};


// --- STYLES ---
const styles: { [key: string]: React.CSSProperties } = {
  // General
  container: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '100vh',
    padding: '20px',
    boxSizing: 'border-box'
  },
  // Login Page
  loginCard: {
    background: 'rgba(255, 255, 255, 0.9)',
    padding: '40px',
    borderRadius: '20px',
    boxShadow: '0 8px 32px 0 rgba(255,150,180,0.2)',
    backdropFilter: 'blur(4px)',
    border: '1px solid rgba(255, 255, 255, 0.18)',
    textAlign: 'center',
    maxWidth: '400px',
    width: '100%',
  },
  loginTitle: {
    color: '#d63384',
    marginBottom: '30px'
  },
  input: {
    width: '100%',
    padding: '12px 20px',
    margin: '10px 0',
    display: 'inline-block',
    border: '1px solid #ffb6c1',
    borderRadius: '10px',
    boxSizing: 'border-box',
    textAlign: 'right',
    fontFamily: '"Cairo", sans-serif',
    fontSize: '1rem',
  },
  textarea: {
    minHeight: '100px',
    resize: 'vertical',
  },
  button: {
    background: 'linear-gradient(45deg, #ff80b3, #ff66a3)',
    color: 'white',
    padding: '14px 20px',
    margin: '20px 0',
    border: 'none',
    borderRadius: '10px',
    cursor: 'pointer',
    width: '100%',
    fontSize: '1.1rem',
    fontWeight: 'bold',
    transition: 'transform 0.2s, background 0.3s',
  },
  buttonHover: {
      background: 'linear-gradient(45deg, #ff66a3, #ff4d94)',
      transform: 'scale(1.02)'
  },
  secondaryButton: {
    background: '#ccc',
    color: '#333',
  },
  // Home Page
  homeContainer: {
    width: '100%',
    maxWidth: '1200px',
    margin: '0 auto',
    padding: '40px 20px',
    textAlign: 'right', // Align content to the right for Arabic
  },
  header: {
    textAlign: 'center',
    color: '#d63384',
    marginBottom: '40px',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  logoutButton: {
    background: '#fff0f6',
    color: '#d63384',
    padding: '10px 20px',
    border: '1px solid #ffb6c1',
    borderRadius: '10px',
    cursor: 'pointer',
    fontSize: '0.9rem',
    fontWeight: 'bold',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
    gap: '25px',
    justifyContent: 'center',
  },
  card: {
    background: 'white',
    borderRadius: '20px',
    padding: '20px',
    boxShadow: '0 4px 10px rgba(255,150,180,0.2)',
    transition: 'all 0.3s ease',
    textAlign: 'center',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: '150px'
  },
  cardTitle: {
    fontSize: '1.5rem',
    color: '#333',
    margin: 0
  },
  // Section & Item Views
  pageContainer: {
    padding: '40px 20px',
    maxWidth: '1000px',
    margin: '0 auto',
    textAlign: 'right', // Align content to the right for Arabic
  },
  pageHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '30px',
    color: '#d63384'
  },
  pageTitle: {
    margin: 0,
  },
  actionButton: {
    background: 'linear-gradient(45deg, #ff80b3, #ff66a3)',
    color: 'white',
    padding: '10px 20px',
    border: 'none',
    borderRadius: '10px',
    cursor: 'pointer',
    fontSize: '1rem',
    fontWeight: 'bold',
  },
  itemCard: {
    background: 'white',
    padding: '20px',
    borderRadius: '20px',
    boxShadow: '0 4px 15px rgba(255,150,180,0.15)',
    marginBottom: '20px',
    textAlign: 'right',
  },
  itemCardHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottom: '1px solid #ffe6f2',
    paddingBottom: '10px',
    marginBottom: '15px',
  },
  itemTitle: {
    color: '#d63384',
    margin: 0,
  },
  itemActions: {
    display: 'flex',
    gap: '10px'
  },
  itemButton: {
    background: 'none',
    border: '1px solid #ffb6c1',
    color: '#d63384',
    padding: '5px 10px',
    borderRadius: '8px',
    cursor: 'pointer',
    fontSize: '0.8rem'
  },
  itemButtonDelete: {
    background: '#dc3545',
    color: 'white',
    border: 'none',
  },
  itemDetailsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: '15px',
    marginBottom: '15px'
  },
  itemDetail: {
    background: '#fff0f6',
    padding: '10px',
    borderRadius: '10px',
  },
  detailLabel: {
    display: 'block',
    fontSize: '0.8rem',
    color: '#888',
    marginBottom: '3px'
  },
  detailValue: {
    fontSize: '1rem',
    fontWeight: 'bold',
    color: '#333'
  },
  // Donors View
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    marginTop: '15px',
    background: '#fff',
    borderRadius: '15px',
    overflow: 'hidden',
    boxShadow: '0 4px 10px rgba(255,150,180,0.15)',
  },
  th: {
    backgroundColor: '#ffb6c1',
    color: 'white',
    textAlign: 'right',
    padding: '12px 15px',
    cursor: 'pointer',
    userSelect: 'none',
  },
  td: {
    padding: '12px 15px',
    borderBottom: '1px solid #eee',
    textAlign: 'right',
  },
  deleteButton: {
      background: '#dc3545', color: 'white', border: 'none', borderRadius: '5px',
      padding: '5px 10px', cursor: 'pointer'
  },
  // Modal
  modalOverlay: {
    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
    background: 'rgba(0, 0, 0, 0.5)', display: 'flex',
    alignItems: 'center', justifyContent: 'center', zIndex: 1100,
  },
  modalContent: {
    background: 'white', padding: '30px', borderRadius: '20px',
    width: '90%', maxWidth: '500px',
    textAlign: 'right',
  },
  // Salou
  salouIcon: {
    position: 'fixed', bottom: '25px', right: '25px', width: '60px', height: '60px', /* Changed to right: 25px */
    background: 'linear-gradient(135deg, #ff80b3, #ff4da6)', borderRadius: '50%',
    cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
    boxShadow: '0 4px 15px rgba(255, 120, 150, 0.5)', zIndex: 1000,
    transition: 'transform 0.2s ease-in-out, box-shadow 0.2s ease-in-out',
  },
  salouIconHover: { // For hover effect
    transform: 'scale(1.08)',
    boxShadow: '0 6px 20px rgba(255, 120, 150, 0.7)',
  },
  salouChatbox: {
    position: 'fixed',
    bottom: '90px',
    right: '25px', /* Changed to right: 25px */
    width: '350px',
    height: '500px',
    background: 'rgba(0, 0, 0, 0.6)', // Darker glassmorphism
    backdropFilter: 'blur(15px)', // Increased blur
    border: '1px solid rgba(255, 255, 255, 0.1)', // Lighter border
    borderRadius: '20px',
    boxShadow: '0 8px 30px rgba(0, 0, 0, 0.6)', // Darker, more pronounced shadow
    overflow: 'hidden',
    flexDirection: 'column',
    zIndex: 1100,
    color: '#eee', // Lighter text for dark theme
  },
  salouMessageContainer: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '10px',
    flexGrow: 1,
    overflowY: 'auto',
  },
  salouMessage: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: '15px 15px 15px 5px',
    padding: '10px 15px',
    maxWidth: '85%',
    alignSelf: 'flex-start',
    textAlign: 'right',
    color: '#f0f0f0',
    fontSize: '0.95rem',
    display: 'flex',
    alignItems: 'flex-start',
    gap: '8px',
  },
  userMessage: {
    backgroundColor: 'rgba(255, 120, 150, 0.2)',
    borderRadius: '15px 15px 5px 15px',
    padding: '10px 15px',
    maxWidth: '85%',
    alignSelf: 'flex-end',
    textAlign: 'right',
    color: '#f0f0f0',
    fontSize: '0.95rem',
  },
  salouInputContainer: {
    display: 'flex',
    gap: '8px',
    alignItems: 'center',
    padding: '10px',
    borderTop: '1px solid rgba(255, 255, 255, 0.1)',
    background: 'rgba(0, 0, 0, 0.1)',
  },
  salouInput: {
    flexGrow: 1,
    padding: '10px 15px',
    borderRadius: '20px',
    border: '1px solid rgba(255, 120, 150, 0.4)',
    background: 'rgba(255, 255, 255, 0.05)',
    color: '#f0f0f0',
    fontFamily: '"Cairo", sans-serif',
    fontSize: '0.95rem',
    outline: 'none',
    boxSizing: 'border-box',
  },
  // Removed salouUtilityButtons and related styles as buttons moved to header
  // salouUtilityButtons: {
  //   display: 'flex',
  //   justifyContent: 'flex-end',
  //   gap: '8px',
  //   padding: '10px',
  //   background: 'rgba(0, 0, 0, 0.1)',
  //   borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
  // },
  salouUtilityButton: { // Style for buttons inside the header utility group
    background: 'rgba(255, 120, 150, 0.3)',
    color: 'white',
    border: 'none',
    borderRadius: '50%',
    padding: '0',
    cursor: 'pointer',
    fontSize: '1rem',
    transition: 'background-color 0.2s, transform 0.2s',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '36px', // Slightly smaller for header
    height: '36px', // Slightly smaller for header
  },
  salouUtilityButtonActive: {
    background: 'linear-gradient(45deg, #ff4d94, #ff0066)',
    transform: 'scale(1.05)',
  },
  salouUtilityButtonHover: {
    backgroundColor: 'rgba(255, 120, 150, 0.5)',
  },
  salouHeaderUtilityGroup: { // New style for grouping utility buttons in header
    display: 'flex',
    gap: '8px',
    alignItems: 'center',
  },
  // New styles for the smart input button
  salouSmartInputButton: {
    background: 'linear-gradient(45deg, #ff80b3, #ff66a3)',
    color: 'white',
    border: 'none',
    borderRadius: '50%',
    cursor: 'pointer',
    fontSize: '1.2rem',
    width: '45px',
    height: '45px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    transition: 'background 0.2s, transform 0.2s',
  },
  salouSmartInputButtonActive: {
    background: 'linear-gradient(45deg, #ff4d94, #ff0066)',
    transform: 'scale(1.05)',
  },
  salouSmartInputButtonHover: {
    background: 'linear-gradient(45deg, #ff66a3, #ff4d94)',
  },
  statusText: {
    textAlign: 'center',
    color: 'rgba(255, 255, 255, 0.7)',
    fontSize: '0.85rem',
    marginBottom: '8px',
    minHeight: '1.2em', // Reserve space to prevent layout shift
    padding: '0 10px',
  },
  salouChatHeader: {
    padding: '10px',
    background: 'rgba(0, 0, 0, 0.15)',
    borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
    color: '#fff',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    fontSize: '1.1rem',
    fontWeight: 'bold',
  },
  salouChatHeaderCloseButton: {
    background: 'none',
    border: 'none',
    color: 'white',
    fontSize: '1.5rem',
    cursor: 'pointer',
    opacity: 0.7,
  },
  salouSpeechBubbleIcon: {
    width: '24px',
    height: '24px',
    borderRadius: '50%',
    backgroundColor: '#ffb6c1',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginRight: '5px',
  },
  userVideoFeed: {
    position: 'absolute',
    top: '10px',
    left: '10px', // Adjusted for RTL layout
    width: '100px',
    height: '75px',
    borderRadius: '10px',
    backgroundColor: '#333',
    objectFit: 'cover',
    border: '2px solid rgba(255, 120, 150, 0.5)',
    zIndex: 1,
    boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
  },
  // New style for the search input in HomeView
  searchInput: {
    width: 'calc(100% - 40px)', // Adjust width for parent padding
    padding: '12px 20px',
    margin: '0 auto 30px auto', // Centered and spaced below header
    display: 'block', // Allows margin auto for horizontal centering
    border: '1px solid #ffb6c1',
    borderRadius: '10px',
    boxSizing: 'border-box',
    textAlign: 'right',
    fontFamily: '"Cairo", sans-serif',
    fontSize: '1rem',
    outline: 'none', // Remove default focus outline
    boxShadow: '0 2px 8px rgba(255,150,180,0.1)', // Subtle shadow
  },
};

// --- COMPONENTS ---

// Icons using SVG for better styling and flexibility
const MicIcon = ({ active }: { active: boolean }) => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path>
        <path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
        <line x1="12" y1="19" x2="12" y2="23"></line>
        <line x1="8" y1="23" x2="16" y2="23"></line>
    </svg>
);

const SendIcon = () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <line x1="22" y1="2" x2="11" y2="13"></line>
        <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
    </svg>
);

const PhoneCallIcon = ({ active }: { active: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 3.08 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path>
  </svg>
);

const VideoCameraIcon = ({ active }: { active: boolean }) => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M23 7l-7 5 7 5V7z"></path>
        <rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect>
    </svg>
);

const VolumeMuteIcon = ({ active }: { active: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {active ? (
      <>
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
        <line x1="23" y1="9" x2="17" y2="15"></line>
        <line x1="17" y1="9" x2="23" y2="15"></line>
      </>
    ) : (
      <>
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
      </>
    )}
  </svg>
);

const StopCircleIcon = () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10"></circle>
        <rect x="9" y="9" width="6" height="6"></rect>
    </svg>
);

const CloseIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18"></line>
    <line x1="6" y1="6" x2="18" y2="18"></line>
  </svg>
);

const SalouRobotIcon = () => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"></path>
    <path d="M10.5 20.5L9 18l-1.5 2.5V22h9v-1.5L15 18l-1.5 2.5"></path>
    <path d="M7 4h.01"></path>
    <path d="M17 4h.01"></path>
    <path d="M10 10c1.09-.58 2.2-.58 3 0"></path>
  </svg>
);


const SalouAvatar = ({ status = 'idle' }: { status: 'idle' | 'listening' | 'speaking' | 'error' | 'connecting' | 'thinking' }) => {
  return (
    <svg viewBox="0 0 100 100" className={`salou-avatar ${status}`} style={{ width: '100%', height: '100%' }}>
      <defs>
        <radialGradient id="salou-glow-gradient" cx="50%" cy="50%" r="50%" fx="50%" fy="50%">
          <stop offset="0%" className="gradient-stop-start" style={{ stopColor: 'rgba(255, 255, 255, 0.7)' }} />
          <stop offset="100%" className="gradient-stop-end" style={{ stopColor: 'rgba(255, 255, 255, 0)' }} />
        </radialGradient>
        <filter id="salou-filter-glow">
          <feGaussianBlur in="SourceGraphic" stdDeviation="3" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {/* The outer circle for the main glow effect, will be animated by CSS for status */}
      <circle className="salou-outer-circle" cx="50" cy="50" r="48" fill="url(#salou-glow-gradient)" />
      <g className="salou-face-wrapper">
        <circle cx="50" cy="50" r="35" fill="#ffcce0" /> {/* Inner face color */}
        <g>
          <ellipse className="salou-eye" cx="38" cy="45" rx="3" ry="5" fill="#333" />
          <ellipse className="salou-eye" cx="62" cy="45" rx="3" ry="5" fill="#333" />
        </g>
        <path className="salou-mouth" d="M 45 60 Q 50 65 55 60" stroke="#333" strokeWidth="2" fill="none" strokeLinecap="round" />
        {/* Antennae */}
        <line x1="35" y1="25" x2="30" y2="15" stroke="#ff80b3" strokeWidth="2" strokeLinecap="round" />
        <circle className="salou-antenna-tip" cx="30" cy="15" r="4" fill="#ff4da6" />
        <line x1="65" y1="25" x2="70" y2="15" stroke="#ff80b3" strokeWidth="2" strokeLinecap="round" />
        <circle className="salou-antenna-tip" cx="70" cy="15" r="4" fill="#ff4da6" />
      </g>
    </svg>
  );
};

// --- Login View Component ---
interface LoginViewProps {
    onLoginSuccess: () => void;
}

const LoginView: React.FC<LoginViewProps> = ({ onLoginSuccess }) => {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');

    const handleLogin = (e: React.FormEvent) => {
        e.preventDefault();
        if (username === 'dina' && password === '180314') {
            onLoginSuccess();
        } else {
            setError('اسم المستخدم أو كلمة المرور غير صحيحة.');
        }
    };

    return (
        <div style={styles.container}>
            <form style={styles.loginCard} onSubmit={handleLogin}>
                <h1 style={styles.loginTitle}>تسجيل الدخول إلى موقع دينا</h1>
                <input
                    type="text"
                    style={styles.input}
                    placeholder="اسم المستخدم"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    aria-label="اسم المستخدم"
                />
                <input
                    type="password"
                    style={styles.input}
                    placeholder="كلمة المرور"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    aria-label="كلمة المرور"
                />
                {error && <p style={{ color: '#dc3545', margin: '10px 0' }}>{error}</p>}
                <button
                    type="submit"
                    style={styles.button}
                    onMouseEnter={(e) => Object.assign(e.currentTarget.style, styles.buttonHover)}
                    onMouseLeave={(e) => Object.assign(e.currentTarget.style, styles.button)}
                >
                    تسجيل الدخول
                </button>
            </form>
        </div>
    );
};


// --- Home View Component ---
interface HomeViewProps {
    onSectionClick: (sectionId: string) => void;
    sections: Section[];
    onLogout: () => void;
    searchTerm: string; // New prop for search term
    onSearchChange: (term: string) => void; // New prop for search term change handler
}

const HomeView: React.FC<HomeViewProps> = ({ onSectionClick, sections, onLogout, searchTerm, onSearchChange }) => (
    <div style={styles.homeContainer}>
        <div style={styles.header}>
            <h1 style={styles.pageTitle}>أهلاً بك يا سالم في موقع دينا للتبرعات 🌸</h1>
            <button style={styles.logoutButton} onClick={onLogout}>تسجيل الخروج</button>
        </div>
        {/* Search Input */}
        <input
            type="text"
            style={styles.searchInput}
            placeholder="البحث بالاسم أو التفاصيل..."
            value={searchTerm}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="البحث في الأقسام"
        />
        <p style={{ textAlign: 'center', color: '#666', fontSize: '1.1em', marginBottom: '40px' }}>اختر أحد الأقسام أدناه لإدارة التبرعات.</p>

        <div style={styles.grid}>
            {sections.map(section => (
                <div
                    key={section.id}
                    style={styles.card}
                    onClick={() => onSectionClick(section.id)}
                    // Fix: Refactor onMouseEnter/onMouseLeave to use Object.assign for styles
                    onMouseEnter={(e) => {
                      Object.assign(e.currentTarget.style, {
                        transform: 'scale(1.05)',
                        background: '#fff0f6',
                        boxShadow: '0 6px 15px rgba(255, 150, 180, 0.4)',
                      });
                    }}
                    onMouseLeave={(e) => {
                      Object.assign(e.currentTarget.style, {
                        transform: 'none',
                        background: styles.card.background,
                        boxShadow: styles.card.boxShadow,
                      });
                    }}
                    aria-label={`قسم ${section.name}`}
                    tabIndex={0}
                >
                    <span style={{ fontSize: '3em', marginBottom: '10px' }}>{section.icon}</span>
                    <h3 style={styles.cardTitle}>{section.name}</h3>
                </div>
            ))}
        </div>
    </div>
);


// --- Modals for Add/Edit Item/Donor ---
interface AddEditItemModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (item: Partial<Item>) => void;
    initialItem?: Item;
    sectionName: string;
}

const AddEditItemModal: React.FC<AddEditItemModalProps> = ({ isOpen, onClose, onSave, initialItem, sectionName }) => {
    const [title, setTitle] = useState(initialItem?.title || '');
    const [region, setRegion] = useState(initialItem?.region || '');
    const [beneficiary, setBeneficiary] = useState(initialItem?.beneficiary || '');
    const [details, setDetails] = useState(initialItem?.details || '');

    useEffect(() => {
        if (initialItem) {
            setTitle(initialItem.title);
            setRegion(initialItem.region);
            setBeneficiary(initialItem.beneficiary);
            setDetails(initialItem.details);
        } else {
            setTitle('');
            setRegion('');
            setBeneficiary('');
            setDetails('');
        }
    }, [initialItem]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        onSave({ title, region, beneficiary, details, date: initialItem?.date || new Date().toISOString().slice(0, 10) });
        onClose();
    };

    if (!isOpen) return null;

    return (
        <div style={styles.modalOverlay}>
            <div style={styles.modalContent}>
                <h3 style={{ color: '#d63384', marginBottom: '20px' }}>{initialItem ? 'تعديل بيانات البند' : `إضافة بند جديد لـ ${sectionName}`}</h3>
                <form onSubmit={handleSubmit}>
                    <input style={styles.input} type="text" placeholder="العنوان" value={title} onChange={(e) => setTitle(e.target.value)} required />
                    <input style={styles.input} type="text" placeholder="المنطقة" value={region} onChange={(e) => setRegion(e.target.value)} required />
                    <input style={styles.input} type="text" placeholder="المستفيد" value={beneficiary} onChange={(e) => setBeneficiary(e.target.value)} required />
                    <textarea style={{ ...styles.input, ...styles.textarea }} placeholder="التفاصيل" value={details} onChange={(e) => setDetails(e.target.value)} required />
                    <button style={styles.button} type="submit">حفظ</button>
                    <button style={{ ...styles.button, ...styles.secondaryButton, marginTop: '10px' }} type="button" onClick={onClose}>إلغاء</button>
                </form>
            </div>
        </div>
    );
};

interface AddDonorModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (donor: Omit<Donor, 'id'>) => void;
}

const AddDonorModal: React.FC<AddDonorModalProps> = ({ isOpen, onClose, onSave }) => {
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [amount, setAmount] = useState<number | ''>('');
    const [meals, setMeals] = useState<number | ''>('');

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        onSave({ name, phone, amount: Number(amount), meals: Number(meals) });
        onClose();
    };

    if (!isOpen) return null;

    return (
        <div style={styles.modalOverlay}>
            <div style={styles.modalContent}>
                <h3 style={{ color: '#d63384', marginBottom: '20px' }}>إضافة متبرع جديد</h3>
                <form onSubmit={handleSubmit}>
                    <input style={styles.input} type="text" placeholder="اسم المتبرع" value={name} onChange={(e) => setName(e.target.value)} required />
                    <input style={styles.input} type="tel" placeholder="رقم الهاتف" value={phone} onChange={(e) => setPhone(e.target.value)} required />
                    <input style={styles.input} type="number" step="0.01" placeholder="المبلغ" value={amount} onChange={(e) => setAmount(Number(e.target.value))} required />
                    <input style={styles.input} type="number" placeholder="عدد الوجبات" value={meals} onChange={(e) => setMeals(Number(e.target.value))} required />
                    <button style={styles.button} type="submit">حفظ</button>
                    <button style={{ ...styles.button, ...styles.secondaryButton, marginTop: '10px' }} type="button" onClick={onClose}>إلغاء</button>
                </form>
            </div>
        </div>
    );
};

interface DeleteConfirmationModalProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void;
    message: string;
}

const DeleteConfirmationModal: React.FC<DeleteConfirmationModalProps> = ({ isOpen, onClose, onConfirm, message }) => {
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');

    const handleDelete = () => {
        if (password === '180314') { // Hardcoded password as per requirements
            onConfirm();
            onClose();
            setPassword('');
            setError('');
        } else {
            setError('كلمة المرور غير صحيحة.');
        }
    };

    if (!isOpen) return null;

    return (
        <div style={styles.modalOverlay}>
            <div style={styles.modalContent}>
                <h3 style={{ color: '#dc3545', marginBottom: '20px' }}>تأكيد الحذف</h3>
                <p>{message}</p>
                <input
                    type="password"
                    style={styles.input}
                    placeholder="أدخل كلمة المرور لتأكيد الحذف"
                    value={password}
                    onChange={(e) => { setPassword(e.target.value); setError(''); }}
                />
                {error && <p style={{ color: '#dc3545', margin: '10px 0' }}>{error}</p>}
                <button style={{ ...styles.button, background: '#dc3545', margin: '20px 0 10px 0' }} onClick={handleDelete}>تأكيد الحذف</button>
                <button style={{ ...styles.button, ...styles.secondaryButton }} onClick={onClose}>إلغاء</button>
            </div>
        </div>
    );
};


// --- Section List View Component ---
interface SectionListViewProps {
    sectionName: string;
    sectionId: string;
    onBack: () => void;
    onItemClick: (itemId: number) => void;
    items: Item[]; // Pass items from parent (already filtered if a search term is active)
    onAddItem: (newItem: Partial<Item>) => void;
}

const SectionListView: React.FC<SectionListViewProps> = ({ sectionName, sectionId, onBack, onItemClick, items, onAddItem }) => {
    const [showAddItemModal, setShowAddItemModal] = useState(false);

    const handleSaveNewItem = (itemData: Partial<Item>) => {
      onAddItem(itemData);
    };

    return (
        <div style={styles.pageContainer}>
            <div style={styles.pageHeader}>
                <button style={{ ...styles.actionButton, ...styles.secondaryButton }} onClick={onBack}>العودة للأقسام</button>
                <h1 style={styles.pageTitle}>{sectionName}</h1>
                <button style={styles.actionButton} onClick={() => setShowAddItemModal(true)}>إضافة بند جديد</button>
            </div>

            {items.length === 0 ? (
                <p style={{ textAlign: 'center', color: '#666' }}>لا توجد بنود في هذا القسم حتى الآن.</p>
            ) : (
                items.map(item => (
                    <div key={item.id} style={styles.itemCard} onClick={() => onItemClick(item.id)}>
                        <h3 style={styles.itemTitle}>{item.title}</h3>
                        <p style={{ color: '#888' }}>تاريخ الإضافة: {item.date}</p>
                    </div>
                ))
            )}

            <AddEditItemModal
                isOpen={showAddItemModal}
                onClose={() => setShowAddItemModal(false)}
                onSave={handleSaveNewItem}
                sectionName={sectionName}
            />
        </div>
    );
};


// --- Section View (Item Details) Component ---
interface SectionViewProps {
    sectionName: string;
    sectionId: string;
    item: Item;
    onBack: () => void;
    onUpdateItem: (updatedItem: Item) => void;
    onDeleteItem: (itemId: number) => void;
    onAddDonor: (itemId: number, newDonor: Omit<Donor, 'id'>) => void;
    onDeleteDonor: (itemId: number, donorId: number) => void;
}

const SectionView: React.FC<SectionViewProps> = ({ sectionName, sectionId, item, onBack, onUpdateItem, onDeleteItem, onAddDonor, onDeleteDonor }) => {
    const [showEditItemModal, setShowEditItemModal] = useState(false);
    const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
    const [showAddDonorModal, setShowAddDonorModal] = useState(false);
    const [showDeleteDonorConfirmation, setShowDeleteDonorConfirmation] = useState(false);
    const [donorToDelete, setDonorToDelete] = useState<Donor | null>(null);

    const handleSaveItem = (updatedData: Partial<Item>) => {
        onUpdateItem({ ...item, ...updatedData });
    };

    const totalAmount = useMemo(() => item.donors?.reduce((sum, donor) => sum + donor.amount, 0) || 0, [item.donors]);
    const totalMeals = useMemo(() => item.donors?.reduce((sum, donor) => sum + donor.meals, 0) || 0, [item.donors]);

    const handleConfirmDeleteItem = () => {
      onDeleteItem(item.id);
      onBack(); // Go back to list after deletion
    };

    const handleConfirmDeleteDonor = () => {
      if (donorToDelete) {
        onDeleteDonor(item.id, donorToDelete.id);
        setDonorToDelete(null);
      }
    };

    return (
        <div style={styles.pageContainer}>
            <div style={styles.pageHeader}>
                <button style={{ ...styles.actionButton, ...styles.secondaryButton }} onClick={onBack}>العودة للبنود</button>
                <h1 style={styles.pageTitle}>تفاصيل البند: {item.title}</h1>
                <div style={styles.itemActions}>
                  <button style={styles.actionButton} onClick={() => setShowEditItemModal(true)}>تعديل</button>
                  <button style={{ ...styles.actionButton, ...styles.itemButtonDelete }} onClick={() => setShowDeleteConfirmation(true)}>حذف البند</button>
                </div>
            </div>

            <div style={styles.itemCard}>
              <div style={styles.itemDetailsGrid}>
                <div style={styles.itemDetail}>
                  <span style={styles.detailLabel}>العنوان:</span>
                  <span style={styles.detailValue}>{item.title}</span>
                </div>
                <div style={styles.itemDetail}>
                  <span style={styles.detailLabel}>المنطقة:</span>
                  <span style={styles.detailValue}>{item.region}</span>
                </div>
                <div style={styles.itemDetail}>
                  <span style={styles.detailLabel}>المستفيد:</span>
                  <span style={styles.detailValue}>{item.beneficiary}</span>
                </div>
                <div style={styles.itemDetail}>
                  <span style={styles.detailLabel}>تاريخ الإضافة:</span>
                  <span style={styles.detailValue}>{item.date}</span>
                </div>
              </div>
              <div style={{...styles.itemDetail, backgroundColor: '#f9f9f9', gridColumn: '1 / -1'}}>
                  <span style={styles.detailLabel}>التفاصيل:</span>
                  <span style={styles.detailValue}>{item.details}</span>
              </div>
            </div>

            {sectionId === 'etaam' && (
                <div style={{ marginTop: '30px' }}>
                    <div style={styles.pageHeader}>
                        <h2 style={{ ...styles.pageTitle, fontSize: '1.5rem' }}>المتبرعون</h2>
                        <button style={styles.actionButton} onClick={() => setShowAddDonorModal(true)}>إضافة متبرع</button>
                    </div>

                    {item.donors && item.donors.length > 0 ? (
                        <>
                            <table style={styles.table}>
                                <thead>
                                    <tr>
                                        <th style={styles.th}>الاسم</th>
                                        <th style={styles.th}>الهاتف</th>
                                        <th style={styles.th}>المبلغ</th>
                                        <th style={styles.th}>الوجبات</th>
                                        <th style={styles.th}>الإجراء</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {item.donors.map(donor => (
                                        <tr key={donor.id}>
                                            <td style={styles.td}>{donor.name}</td>
                                            <td style={styles.td}>{donor.phone}</td>
                                            <td style={styles.td}>{donor.amount.toFixed(2)}</td>
                                            <td style={styles.td}>{donor.meals}</td>
                                            <td style={styles.td}>
                                                <button
                                                    style={styles.deleteButton}
                                                    onClick={() => {
                                                        setDonorToDelete(donor);
                                                        setShowDeleteDonorConfirmation(true);
                                                    }}
                                                >
                                                    حذف
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            <div style={{ ...styles.itemCard, marginTop: '20px', padding: '15px 20px', background: '#e6ffed', boxShadow: '0 2px 8px rgba(100,200,100,0.2)' }}>
                                <p style={{ margin: '5px 0', fontSize: '1.1rem', fontWeight: 'bold', color: '#28a745' }}>الإجمالي الكلي للمبالغ: {totalAmount.toFixed(2)}</p>
                                <p style={{ margin: '5px 0', fontSize: '1.1rem', fontWeight: 'bold', color: '#28a745' }}>الإجمالي الكلي للوجبات: {totalMeals}</p>
                            </div>
                        </>
                    ) : (
                        <p style={{ textAlign: 'center', color: '#666' }}>لا يوجد متبرعون لهذا البند.</p>
                    )}
                </div>
            )}

            <AddEditItemModal
                isOpen={showEditItemModal}
                onClose={() => setShowEditItemModal(false)}
                onSave={handleSaveItem}
                initialItem={item}
                sectionName={sectionName}
            />

            <DeleteConfirmationModal
                isOpen={showDeleteConfirmation}
                onClose={() => setShowDeleteConfirmation(false)}
                onConfirm={handleConfirmDeleteItem}
                message={`هل أنت متأكد من حذف البند "${item.title}"؟ لا يمكن التراجع عن هذا الإجراء.`}
            />

            <AddDonorModal
                isOpen={showAddDonorModal}
                onClose={() => setShowAddDonorModal(false)}
                onSave={(newDonor) => onAddDonor(item.id, newDonor)}
            />

            <DeleteConfirmationModal
                isOpen={showDeleteDonorConfirmation}
                onClose={() => {setShowDeleteDonorConfirmation(false); setDonorToDelete(null);}}
                onConfirm={handleConfirmDeleteDonor}
                message={`هل أنت متأكد من حذف المتبرع "${donorToDelete?.name}"؟ لا يمكن التراجع عن هذا الإجراء.`}
            />
        </div>
    );
};

// --- Salou Chatbot Component ---
interface SalouChatbotProps {
  onSendMessage: (message: string, isVoice: boolean) => void;
  messages: ChatMessage[];
  salouStatus: 'idle' | 'listening' | 'speaking' | 'error' | 'connecting' | 'thinking';
  currentInputTranscription: string;
  isMicActive: boolean;
  isCallActive: boolean;
  isCameraActive: boolean;
  isMuted: boolean;
  onToggleMic: () => void;
  onToggleCall: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => void;
  onCloseChat: () => void;
  userVideoRef: React.RefObject<HTMLVideoElement>;
}

const SalouChatbot: React.FC<SalouChatbotProps> = ({
  onSendMessage, messages, salouStatus, currentInputTranscription,
  isMicActive, isCallActive, isCameraActive, isMuted,
  onToggleMic, onToggleCall, onToggleCamera, onToggleMute,
  onCloseChat, userVideoRef
}) => {
  const [inputText, setInputText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, currentInputTranscription]);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (inputText.trim()) {
      onSendMessage(inputText, false);
      setInputText('');
    }
  };

  const displayStatusText = () => {
    switch (salouStatus) {
      case 'listening': return 'سالو يستمع...';
      case 'speaking': return 'سالو يتحدث...';
      case 'connecting': return 'جاري الاتصال بسالو...';
      case 'thinking': return 'سالو يفكر...';
      case 'error': return 'حدث خطأ. حاول مرة أخرى.';
      default: return '';
    }
  };

  return (
    <div style={styles.salouChatbox} className="salou-chatbox">
      <div style={styles.salouChatHeader}>
        <div style={styles.salouHeaderUtilityGroup}>
          <button
            style={{...styles.salouUtilityButton, ...(isCallActive ? styles.salouUtilityButtonActive : {})}}
            onClick={onToggleCall}
            aria-label={isCallActive ? 'إنهاء المكالمة' : 'بدء مكالمة صوتية'}
          >
            <PhoneCallIcon active={isCallActive} />
          </button>
          <button
            style={{...styles.salouUtilityButton, ...(isCameraActive ? styles.salouUtilityButtonActive : {})}}
            onClick={onToggleCamera}
            aria-label={isCameraActive ? 'إيقاف الكاميرا' : 'تشغيل الكاميرا'}
          >
            <VideoCameraIcon active={isCameraActive} />
          </button>
          <button
            style={{...styles.salouUtilityButton, ...(isMuted ? styles.salouUtilityButtonActive : {})}}
            onClick={onToggleMute}
            aria-label={isMuted ? 'إلغاء كتم الصوت' : 'كتم صوت سالو'}
          >
            <VolumeMuteIcon active={isMuted} />
          </button>
        </div>
        <span>سالو المساعد الذكي 🌸</span>
        <button style={styles.salouChatHeaderCloseButton} onClick={onCloseChat} aria-label="إغلاق الدردشة">
          <CloseIcon />
        </button>
      </div>

      {/* Removed the separate salouUtilityButtons container as buttons are now in the header */}
      {/* <div style={styles.salouUtilityButtons}>...</div> */}

      <div style={styles.salouMessageContainer}>
        {isCameraActive && (
          <video
            ref={userVideoRef}
            style={styles.userVideoFeed}
            autoPlay
            playsInline
            muted
            aria-label="Your video feed"
          ></video>
        )}
        {messages.map((msg) => (
          <div
            key={msg.id}
            style={msg.sender === 'user' ? styles.userMessage : styles.salouMessage}
            role="status"
            aria-live="polite"
          >
            {msg.sender === 'salou' && (
              <div style={styles.salouSpeechBubbleIcon}>
                <SalouRobotIcon />
              </div>
            )}
            {msg.text}
          </div>
        ))}
        {currentInputTranscription && (
          <div style={styles.userMessage} aria-live="polite" role="status">
            {currentInputTranscription}
          </div>
        )}
        {salouStatus === 'thinking' || salouStatus === 'speaking' || salouStatus === 'connecting' ? (
          <div style={{...styles.salouMessage, alignSelf: 'flex-start', color: 'rgba(255,255,255,0.7)'}}>
            <span className="typing-indicator"><span>.</span><span>.</span><span>.</span></span>
          </div>
        ) : null}
        <div ref={messagesEndRef} />
      </div>

      <p style={styles.statusText}>{displayStatusText()}</p>

      <form onSubmit={handleSubmit} style={styles.salouInputContainer}>
        <input
          type="text"
          style={styles.salouInput}
          placeholder={isMicActive ? 'تحدث مع سالو...' : 'اكتب رسالة لسالو...'}
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          disabled={isMicActive}
          className="salou-input" // Add class for placeholder styling
          aria-label="رسالة إلى سالو"
        />
        <button
          type="button"
          style={{...styles.salouSmartInputButton, ...(isMicActive ? styles.salouSmartInputButtonActive : {})}}
          onClick={onToggleMic}
          onMouseEnter={(e) => Object.assign(e.currentTarget.style, styles.salouSmartInputButtonHover)}
          onMouseLeave={(e) => Object.assign(e.currentTarget.style, isMicActive ? styles.salouSmartInputButtonActive : styles.salouSmartInputButton)}
          aria-label={isMicActive ? 'إيقاف الميكروفون' : 'تشغيل الميكروفون'}
        >
          <MicIcon active={isMicActive} />
        </button>
        <button
          type="submit"
          style={{...styles.salouSmartInputButton}}
          onClick={handleSubmit}
          onMouseEnter={(e) => Object.assign(e.currentTarget.style, styles.salouSmartInputButtonHover)}
          onMouseLeave={(e) => Object.assign(e.currentTarget.style, styles.salouSmartInputButton)}
          disabled={!inputText.trim()}
          aria-label="إرسال رسالة نصية"
        >
          <SendIcon />
        </button>
      </form>
    </div>
  );
};


// --- Main Application Component ---
const App: React.FC = () => {
    const [isLoggedIn, setIsLoggedIn] = useState(false);
    const [currentView, setCurrentView] = useState<'home' | 'sectionList' | 'itemView'>('home');
    const [selectedSection, setSelectedSection] = useState<Section | null>(null);
    const [selectedItem, setSelectedItem] = useState<Item | null>(null);
    const [allSections, setAllSections] = useState<Section[]>([
        { id: 'etaam', name: 'الإطعام', icon: '🍽️' },
        { id: 'sadaka', name: 'الصدقة', icon: '💰' },
        { id: 'madaris', name: 'المدارس', icon: '🏫' },
        { id: 'adwiya', name: 'الأدوية', icon: '💊' },
        { id: 'amaliat', name: 'العمليات', icon: '🏥' },
        { id: 'ramadan', name: 'رمضان', icon: '🌙' },
        { id: 'zabhia', name: 'الذبيحة', icon: '🐑' },
        { id: 'araes', name: 'العرائس', icon: '👰' },
        { id: 'sadaka_garia', name: 'الصدقات الجارية', icon: '🌿' },
        { id: 'masharee', name: 'المشاريع', icon: '🧱' },
    ]);
    const [dataItems, setDataItems] = useState<{ [sectionId: string]: Item[] }>(DUMMY_ITEMS);

    // New: State for search term
    const [searchTerm, setSearchTerm] = useState('');

    // Salou State
    const [isSalouChatVisible, setIsSalouChatVisible] = useState(false);
    const [salouMessages, setSalouMessages] = useState<ChatMessage[]>([]);
    const [salouStatus, setSalouStatus] = useState<'idle' | 'listening' | 'speaking' | 'error' | 'connecting' | 'thinking'>('idle');
    const [isMicActive, setIsMicActive] = useState(false);
    const [isCallActive, setIsCallActive] = useState(false);
    const [isCameraActive, setIsCameraActive] = useState(false);
    const [isMuted, setIsMuted] = useState(false);
    const [currentInputTranscription, setCurrentInputTranscription] = useState('');

    const mediaStreamRef = useRef<MediaStream | null>(null);
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const audioChunksRef = useRef<Blob[]>([]);
    const inputAudioContextRef = useRef<AudioContext | null>(null);
    const outputAudioContextRef = useRef<AudioContext | null>(null);
    const inputNodeRef = useRef<GainNode | null>(null);
    const outputNodeRef = useRef<GainNode | null>(null);
    const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);
    const salouAudioSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
    const nextStartTimeRef = useRef(0);
    const sessionPromiseRef = useRef<Promise<LiveSession> | null>(null);
    const aiRef = useRef<GoogleGenAI | null>(null);
    const chatRef = useRef<Chat | null>(null);
    const userVideoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const frameIntervalRef = useRef<number | null>(null);


    const addMessage = (text: string, sender: 'user' | 'salou') => {
      setSalouMessages(prev => [...prev, { id: Date.now(), text, sender }]);
    };

    // --- Salou Audio Processing Functions ---
    const decodeAudioDataMemo = useCallback(decodeAudioData, []);
    const createBlobMemo = useCallback(createBlob, []);
    const encodeMemo = useCallback(encode, []);
    const decodeMemo = useCallback(decode, []);

    const playSalouAudio = useCallback(async (base64EncodedAudioString: string) => {
      if (isMuted) return;

      if (!outputAudioContextRef.current) {
        // Fix: Add type assertion for window.webkitAudioContext to resolve TypeScript error
        outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({sampleRate: 24000});
        outputNodeRef.current = outputAudioContextRef.current.createGain();
        outputNodeRef.current.connect(outputAudioContextRef.current.destination);
      }

      nextStartTimeRef.current = Math.max(
        nextStartTimeRef.current,
        outputAudioContextRef.current.currentTime,
      );

      try {
        const audioBuffer = await decodeAudioDataMemo(
          decodeMemo(base64EncodedAudioString),
          outputAudioContextRef.current,
        );
        const source = outputAudioContextRef.current.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(outputNodeRef.current!);
        source.addEventListener('ended', () => {
          salouAudioSourcesRef.current.delete(source);
          // If no more audio is playing, reset status to thinking or idle
          if (salouAudioSourcesRef.current.size === 0 && salouStatus === 'speaking') {
            setSalouStatus('idle'); // Or 'thinking' if still processing
          }
        });

        source.start(nextStartTimeRef.current);
        nextStartTimeRef.current = nextStartTimeRef.current + audioBuffer.duration;
        salouAudioSourcesRef.current.add(source);
        setSalouStatus('speaking'); // Set status when audio starts playing
      } catch (error) {
        console.error("Error decoding or playing audio:", error);
        setSalouStatus('error');
      }
    }, [isMuted, decodeAudioDataMemo, decodeMemo, salouStatus]);

    const stopAllSalouAudio = useCallback(() => {
      for (const source of salouAudioSourcesRef.current.values()) {
        source.stop();
      }
      salouAudioSourcesRef.current.clear();
      nextStartTimeRef.current = 0;
      if (salouStatus === 'speaking') {
        setSalouStatus('idle'); // Reset to idle after stopping
      }
    }, [salouStatus]);


    // --- Salou Live API Session Management ---
    const setupLiveSession = useCallback(async () => {
      if (!aiRef.current) {
        // Ensure API key is selected for Veo models, and create a new instance
        const hasKey = await (window as any).aistudio.hasSelectedApiKey();
        if (!hasKey) {
          await (window as any).aistudio.openSelectKey();
          // After selection, assume success and create AI instance.
          // Actual key is injected via process.env.API_KEY
        }
        aiRef.current = new GoogleGenAI({ apiKey: process.env.API_KEY });
      }

      if (sessionPromiseRef.current) return; // Session already being set up

      setSalouStatus('connecting');
      console.log('Attempting to connect to Live API.');

      sessionPromiseRef.current = aiRef.current.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        callbacks: {
          onopen: () => {
            console.log('Live API session opened.');
            setSalouStatus('idle');
            // Play welcome message only if it's the first time or not mid-conversation
            if (salouMessages.length === 0) {
              addMessage('مرحبًا بك في موقع دينا للتبرعات، كيف يمكنني مساعدتك اليوم؟', 'salou'); // Updated welcome message
              // This is a placeholder for playing the sound.mp3.
              // In a real app, you'd load and play sound.mp3 here.
              // For now, let's simulate with text-to-speech if possible or just rely on the text message.
              // await playSalouAudio('...'); // If you had a base64 for 'أهلاً يا سالم، جاهز نبدأ النهارده؟'
            }
          },
          onmessage: async (message) => {
            console.log('Received message from Salou:', message);
            setSalouStatus('idle'); // Assume idle after receiving a message, will change to 'speaking' if audio
            setCurrentInputTranscription(''); // Clear user transcription after Salou responds

            // Handle tool calls first
            if (message.toolCall && message.toolCall.functionCalls?.length > 0) {
              for (const fc of message.toolCall.functionCalls) {
                console.debug('Function call: ', fc);
                addMessage(`(Salou requested: ${fc.name} with args: ${JSON.stringify(fc.args)})`, 'salou');

                // Simulate function execution
                let result = "ok";
                if (fc.name === 'controlLight') {
                  result = `Light brightness set to ${fc.args.brightness}, color temperature set to ${fc.args.colorTemperature}`;
                }

                sessionPromiseRef.current?.then((session) => {
                  session.sendToolResponse({
                    functionResponses: {
                      id : fc.id,
                      name: fc.name,
                      response: { result: result },
                    }
                  });
                });
                addMessage(`(Salou received function result: ${result})`, 'salou');
              }
            }

            // Handle audio output
            const base64EncodedAudioString = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (base64EncodedAudioString) {
              await playSalouAudio(base64EncodedAudioString);
            }

            // Handle output transcription
            if (message.serverContent?.outputTranscription) {
              const text = message.serverContent.outputTranscription.text;
              setSalouMessages(prev => {
                const lastMsg = prev[prev.length - 1];
                if (lastMsg && lastMsg.sender === 'salou' && lastMsg.text.endsWith('...')) {
                  // If Salou was "typing", append to the last message
                  return prev.slice(0, -1).concat({ ...lastMsg, text: text });
                }
                return [...prev, { id: Date.now(), text: text, sender: 'salou', audioPlayed: !!base64EncodedAudioString }];
              });
            }

            // Handle input transcription
            if (message.serverContent?.inputTranscription) {
              setCurrentInputTranscription(message.serverContent.inputTranscription.text);
            }

            if (message.serverContent?.interrupted) {
              console.log('Salou was interrupted.');
              stopAllSalouAudio();
            }

            if (message.serverContent?.turnComplete) {
              console.log('Salou turn complete.');
              // This is where you might finalize a message after all chunks for a turn are received.
            }
          },
          onerror: (e) => {
            console.error('Live API session error:', e);
            setSalouStatus('error');
            addMessage('عذراً، حدث خطأ في الاتصال. حاول مرة أخرى.', 'salou');
            closeLiveSession(); // Attempt to clean up on error
          },
          onclose: (e) => {
            console.log('Live API session closed:', e);
            setSalouStatus('idle');
            sessionPromiseRef.current = null; // Clear the promise on close
            closeLiveSession(); // Perform additional cleanup
          },
        },
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {}, // Enable input transcription
          outputAudioTranscription: {}, // Enable output transcription
          speechConfig: {
            voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Kore'}}, // Using Kore as a gentle female voice
          },
          // Shortened system instruction for faster processing
          systemInstruction: 'أنت سالو، مساعد ذكي ومفيد لديانا. مهمتك هي مساعدة سالم في إدارة موقع التبرعات. تتحدث العربية الفصحى بصوت أنثوي لطيف. كن ودوداً ومباشراً في ردودك، وتجنب التكرار.',
          tools: [{
            functionDeclarations: [{
              name: 'controlLight',
              parameters: {
                type: 'OBJECT',
                description: 'Set the brightness and color temperature of a room light.',
                properties: {
                  brightness: {
                    type: 'NUMBER',
                    description: 'Light level from 0 to 100. Zero is off and 100 is full brightness.',
                  },
                  colorTemperature: {
                    type: 'STRING',
                    description: 'Color temperature of the light fixture such as `daylight`, `cool` or `warm`.',
                  },
                },
                required: ['brightness', 'colorTemperature'],
              },
            }]
          }]
        },
      }).catch(async (error) => {
          console.error("Failed to connect to Live API:", error);
          setSalouStatus('error');
          addMessage('عذراً، لم أستطع الاتصال. يرجى التأكد من مفتاح الـ API الخاص بك.', 'salou');

          // If it's a "Requested entity was not found" error, prompt for key selection
          if (error.message.includes("Requested entity was not found.")) {
              await (window as any).aistudio.openSelectKey();
          }
          sessionPromiseRef.current = null; // Reset the promise if connection failed
      });
    }, [isMuted, playSalouAudio, stopAllSalouAudio, salouMessages.length]); // Dependencies for useCallback

    const closeLiveSession = useCallback(() => {
      sessionPromiseRef.current?.then(session => {
        session.close();
      }).catch(e => console.error("Error closing session:", e));
      sessionPromiseRef.current = null;
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach(track => track.stop());
        mediaStreamRef.current = null;
      }
      if (inputAudioContextRef.current) {
        inputAudioContextRef.current.close();
        inputAudioContextRef.current = null;
      }
      if (outputAudioContextRef.current) {
        outputAudioContextRef.current.close();
        outputAudioContextRef.current = null;
      }
      stopAllSalouAudio();
      setSalouStatus('idle');
      setIsMicActive(false);
      setIsCallActive(false);
      setIsCameraActive(false);
      if (frameIntervalRef.current) {
        window.clearInterval(frameIntervalRef.current);
        frameIntervalRef.current = null;
      }
    }, [stopAllSalouAudio]);


    // --- Microphone Input Handling ---
    const startMicrophone = useCallback(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;

        if (!inputAudioContextRef.current) {
          // Fix: Add type assertion for window.webkitAudioContext to resolve TypeScript error
          inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({sampleRate: 16000});
          inputNodeRef.current = inputAudioContextRef.current.createGain();
          inputNodeRef.current.connect(inputAudioContextRef.current.destination); // Connect to speakers to hear mic input
        }

        const source = inputAudioContextRef.current.createMediaStreamSource(stream);
        scriptProcessorRef.current = inputAudioContextRef.current.createScriptProcessor(4096, 1, 1);

        scriptProcessorRef.current.onaudioprocess = (audioProcessingEvent) => {
          const inputData = audioProcessingEvent.inputBuffer.getChannelData(0);
          const pcmBlob = createBlobMemo(inputData);
          sessionPromiseRef.current?.then((session) => {
            session.sendRealtimeInput({ media: pcmBlob });
          }).catch(error => {
            console.error("Error sending audio to session:", error);
            setSalouStatus('error');
          });
        };

        source.connect(scriptProcessorRef.current);
        scriptProcessorRef.current.connect(inputAudioContextRef.current.destination);
        setIsMicActive(true);
        setSalouStatus('listening');
        console.log('Microphone started.');
      } catch (err) {
        console.error('Error accessing microphone:', err);
        setSalouStatus('error');
        addMessage('عذراً، لا يمكنني الوصول إلى الميكروفون. يرجى التحقق من الأذونات.', 'salou');
        setIsMicActive(false);
      }
    }, [createBlobMemo]);

    const stopMicrophone = useCallback(() => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach(track => track.stop());
        mediaStreamRef.current = null;
      }
      if (scriptProcessorRef.current && inputAudioContextRef.current) {
        scriptProcessorRef.current.disconnect();
        // Disconnecting source too
        // Note: The source from createMediaStreamSource needs to be tracked to disconnect it
        // For simplicity, we assume stopping the tracks and context is enough for cleanup for now.
      }
      if (inputAudioContextRef.current) {
        // Closing context can be disruptive if other nodes are still active.
        // Better to disconnect nodes or let the session close handle it.
        // For now, only close if the entire session is closing.
      }
      setIsMicActive(false);
      if (salouStatus === 'listening') {
        setSalouStatus('idle'); // Back to idle if mic stopped while listening
      }
      console.log('Microphone stopped.');
    }, [salouStatus]);


    // --- Video Camera Input Handling ---
    const startCamera = useCallback(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        if (userVideoRef.current) {
          userVideoRef.current.srcObject = stream;
        }

        // Send video frames
        if (userVideoRef.current && canvasRef.current) {
          const videoEl = userVideoRef.current;
          const canvasEl = canvasRef.current;
          const ctx = canvasEl.getContext('2d');
          const JPEG_QUALITY = 0.7; // Example quality
          const FRAME_RATE = 10; // Frames per second

          frameIntervalRef.current = window.setInterval(() => {
            if (!videoEl || videoEl.paused || videoEl.ended || !ctx || !canvasEl) return;

            canvasEl.width = videoEl.videoWidth;
            canvasEl.height = videoEl.videoHeight;
            ctx.drawImage(videoEl, 0, 0, videoEl.videoWidth, videoEl.videoHeight);
            canvasEl.toBlob(
                async (blob) => {
                    if (blob) {
                        try {
                            const base64Data = await blobToBase64(blob);
                            sessionPromiseRef.current?.then((session) => {
                                session.sendRealtimeInput({
                                    media: { data: base64Data, mimeType: 'image/jpeg' }
                                });
                            }).catch(error => {
                              console.error("Error sending video frame to session:", error);
                              setSalouStatus('error');
                            });
                        } catch (error) {
                            console.error("Error converting blob to base64:", error);
                        }
                    }
                },
                'image/jpeg',
                JPEG_QUALITY
            );
          }, 1000 / FRAME_RATE);
        }

        setIsCameraActive(true);
        console.log('Camera started.');
      } catch (err) {
        console.error('Error accessing camera:', err);
        setSalouStatus('error');
        addMessage('عذراً، لا يمكنني الوصول إلى الكاميرا. يرجى التحقق من الأذونات.', 'salou');
        setIsCameraActive(false);
      }
    }, []);

    const stopCamera = useCallback(() => {
      if (userVideoRef.current?.srcObject) {
        (userVideoRef.current.srcObject as MediaStream).getTracks().forEach(track => track.stop());
        userVideoRef.current.srcObject = null;
      }
      if (frameIntervalRef.current) {
        window.clearInterval(frameIntervalRef.current);
        frameIntervalRef.current = null;
      }
      setIsCameraActive(false);
      console.log('Camera stopped.');
    }, []);


    // --- Salou Chat Interaction Functions ---
    const toggleSalouChat = () => {
        setIsSalouChatVisible(prev => !prev);
    };

    const handleSalouSendMessage = useCallback(async (message: string, isVoice: boolean) => {
        addMessage(message, 'user');
        setSalouStatus('thinking'); // Indicate Salou is processing

        if (isVoice) {
          // If it was a voice input, the transcription would have been sent via live API
          // So, for now, this branch might not do much beyond adding the message.
        } else {
            // For text input, use the chat API
            if (!aiRef.current) {
                // Ensure API key is selected and create a new instance
                const hasKey = await (window as any).aistudio.hasSelectedApiKey();
                if (!hasKey) {
                  await (window as any).aistudio.openSelectKey();
                }
                aiRef.current = new GoogleGenAI({ apiKey: process.env.API_KEY });
            }

            if (!chatRef.current) {
                chatRef.current = aiRef.current.chats.create({
                    model: 'gemini-2.5-flash',
                    config: {
                        // Shortened system instruction for faster processing
                        systemInstruction: 'أنت سالو، مساعد ذكي ومفيد لديانا. مهمتك هي مساعدة سالم في إدارة موقع التبرعات. تتحدث العربية الفصحى بصوت أنثوي لطيف. كن ودوداً ومباشراً في ردودك، وتجنب التكرار.',
                        tools: [{
                          functionDeclarations: [{
                            name: 'controlLight',
                            parameters: {
                              type: 'OBJECT',
                              description: 'Set the brightness and color temperature of a room light.',
                              properties: {
                                brightness: {
                                  type: 'NUMBER',
                                  description: 'Light level from 0 to 100. Zero is off and 100 is full brightness.',
                                },
                                colorTemperature: {
                                  type: 'STRING',
                                  description: 'Color temperature of the light fixture such as `daylight`, `cool` or `warm`.',
                                },
                              },
                              required: ['brightness', 'colorTemperature'],
                            },
                          }]
                        }]
                    },
                });
            }

            try {
                const response = await chatRef.current.sendMessageStream({ message: message });
                let fullResponseText = '';
                for await (const chunk of response) {
                  const textChunk = chunk.text;
                  if (textChunk) {
                    fullResponseText += textChunk;
                    // Update the last message in state with streaming text
                    setSalouMessages(prev => {
                      const lastMsg = prev[prev.length - 1];
                      if (lastMsg && lastMsg.sender === 'salou' && !lastMsg.audioPlayed) {
                        return prev.slice(0, -1).concat({ ...lastMsg, text: fullResponseText });
                      }
                      return [...prev, { id: Date.now(), text: fullResponseText, sender: 'salou', audioPlayed: false }];
                    });
                  }
                }
                setSalouStatus('idle'); // Done thinking/speaking
                // TODO: Add TTS for the fullResponseText if not already handled by Live API
                // For now, we rely on the Live API for audio. If only text chat, TTS would be needed here.
            } catch (error) {
                console.error("Error sending message to chat:", error);
                setSalouStatus('error');
                addMessage('عذراً، حدث خطأ أثناء معالجة طلبك.', 'salou');
            }
        }
    }, [addMessage]);

    const handleToggleMic = useCallback(() => {
      if (isMicActive) {
        stopMicrophone();
      } else {
        startMicrophone();
      }
    }, [isMicActive, startMicrophone, stopMicrophone]);

    const handleToggleCall = useCallback(() => {
      if (isCallActive) {
        closeLiveSession();
        setIsCallActive(false);
      } else {
        setupLiveSession();
        setIsCallActive(true);
      }
    }, [isCallActive, setupLiveSession, closeLiveSession]);

    const handleToggleCamera = useCallback(() => {
      if (isCameraActive) {
        stopCamera();
      } else {
        startCamera();
      }
    }, [isCameraActive, startCamera, stopCamera]);

    const handleToggleMute = useCallback(() => {
      setIsMuted(prev => {
        if (!prev) { // If muting, stop any current audio
          stopAllSalouAudio();
        }
        return !prev;
      });
    }, [stopAllSalouAudio]);


    // --- CRUD Operations for Dummy Data ---
    const handleAddItem = (sectionId: string, newItem: Partial<Item>) => {
      setDataItems(prev => {
        const currentItems = prev[sectionId] || [];
        const newId = currentItems.length > 0 ? Math.max(...currentItems.map(item => item.id)) + 1 : 1;
        const itemWithId: Item = { ...newItem, id: newId, date: newItem.date || new Date().toISOString().slice(0, 10), donors: [] } as Item; // Ensure donors array
        return {
          ...prev,
          [sectionId]: [...currentItems, itemWithId]
        };
      });
    };

    const handleUpdateItem = (sectionId: string, updatedItem: Item) => {
      setDataItems(prev => ({
        ...prev,
        [sectionId]: prev[sectionId].map(item => item.id === updatedItem.id ? updatedItem : item)
      }));
    };

    const handleDeleteItem = (sectionId: string, itemId: number) => {
      setDataItems(prev => ({
        ...prev,
        [sectionId]: prev[sectionId].filter(item => item.id !== itemId)
      }));
      // After deleting, navigate back to section list if the deleted item was currently viewed
      if (selectedItem?.id === itemId) {
        setSelectedItem(null);
        setCurrentView('sectionList');
      }
    };

    const handleAddDonor = (itemId: number, newDonor: Omit<Donor, 'id'>) => {
      if (!selectedSection) return;

      setDataItems(prev => {
        const updatedItems = prev[selectedSection.id].map(item => {
          if (item.id === itemId) {
            const currentDonors = item.donors || [];
            const newDonorId = currentDonors.length > 0 ? Math.max(...currentDonors.map(d => d.id)) + 1 : 1;
            return {
              ...item,
              donors: [...currentDonors, { ...newDonor, id: newDonorId }]
            };
          }
          return item;
        });
        return {
          ...prev,
          [selectedSection.id]: updatedItems
        };
      });
      // Update the selectedItem state to reflect the new donor immediately
      setSelectedItem(prev => {
        if (prev && prev.id === itemId) {
          const currentDonors = prev.donors || [];
          const newDonorId = currentDonors.length > 0 ? Math.max(...currentDonors.map(d => d.id)) + 1 : 1;
          return {
            ...prev,
            donors: [...currentDonors, { ...newDonor, id: newDonorId }]
          };
        }
        return prev;
      });
    };

    const handleDeleteDonor = (itemId: number, donorId: number) => {
      if (!selectedSection) return;

      setDataItems(prev => {
        const updatedItems = prev[selectedSection.id].map(item => {
          if (item.id === itemId && item.donors) {
            return {
              ...item,
              donors: item.donors.filter(donor => donor.id !== donorId)
            };
          }
          return item;
        });
        return {
          ...prev,
          [selectedSection.id]: updatedItems
        };
      });
      // Update the selectedItem state to reflect the deleted donor immediately
      setSelectedItem(prev => {
        if (prev && prev.id === itemId && prev.donors) {
          return {
            ...prev,
            donors: prev.donors.filter(donor => donor.id !== donorId)
          };
        }
        return prev;
      });
    };

    // --- Navigation Handlers ---
    const handleLoginSuccess = () => {
        setIsLoggedIn(true);
        setCurrentView('home');
    };

    const handleLogout = () => {
        setIsLoggedIn(false);
        setCurrentView('home');
        setSelectedSection(null);
        setSelectedItem(null);
        closeLiveSession(); // Ensure Salou session is closed on logout
        setSalouMessages([]); // Clear chat history
        setSearchTerm(''); // Clear search term on logout
    };

    const handleSectionClick = (sectionId: string) => {
        const section = allSections.find(s => s.id === sectionId);
        if (section) {
            setSelectedSection(section);
            setCurrentView('sectionList');
        }
    };

    const handleItemClick = (itemId: number) => {
        if (selectedSection) {
            const item = dataItems[selectedSection.id]?.find(i => i.id === itemId);
            if (item) {
                setSelectedItem(item);
                setCurrentView('itemView');
            }
        }
    };

    const handleBackToHome = () => {
        setCurrentView('home');
        setSelectedSection(null);
        setSelectedItem(null);
        setSearchTerm(''); // Clear search term when returning to home
    };

    const handleBackToSectionList = () => {
        setCurrentView('sectionList');
        setSelectedItem(null);
    };

    // New: Memoized filtered sections for HomeView
    const filteredSections = useMemo(() => {
        if (!searchTerm) {
            return allSections;
        }
        const lowerCaseSearchTerm = searchTerm.toLowerCase();
        return allSections.filter(section =>
            section.name.toLowerCase().includes(lowerCaseSearchTerm)
        );
    }, [allSections, searchTerm]);

    // New: Memoized filtered items for SectionListView
    const filteredSectionItems = useMemo(() => {
        if (!selectedSection || !dataItems[selectedSection.id]) {
            return [];
        }
        if (!searchTerm) {
            return dataItems[selectedSection.id];
        }
        const lowerCaseSearchTerm = searchTerm.toLowerCase();
        return dataItems[selectedSection.id].filter(item =>
            item.title.toLowerCase().includes(lowerCaseSearchTerm) ||
            item.details.toLowerCase().includes(lowerCaseSearchTerm)
        );
    }, [dataItems, selectedSection, searchTerm]);


    // Effect to manage Salou chat visibility class
    useEffect(() => {
      const chatbox = document.getElementById('salou-chatbox');
      if (chatbox) {
        if (isSalouChatVisible) {
          chatbox.classList.add('is-visible');
        } else {
          chatbox.classList.remove('is-visible');
        }
      }
    }, [isSalouChatVisible]);

    // Initial setup for Salou
    useEffect(() => {
      // Setup the Salou live session when the app loads or user logs in.
      // This ensures Salou is ready.
      // Only set up if not already in a session
      if (isLoggedIn && !sessionPromiseRef.current) {
        setupLiveSession();
      }

      // Cleanup on unmount or logout
      return () => {
        closeLiveSession();
      };
    }, [isLoggedIn, setupLiveSession, closeLiveSession]);


    if (!isLoggedIn) {
        return <LoginView onLoginSuccess={handleLoginSuccess} />;
    }

    return (
        <div style={{ position: 'relative', minHeight: '100vh', direction: 'rtl' }}>
            {/* Main content rendering based on currentView */}
            {currentView === 'home' && (
                <HomeView
                    onSectionClick={handleSectionClick}
                    sections={filteredSections} // Use filtered sections here
                    onLogout={handleLogout}
                    searchTerm={searchTerm} // Pass searchTerm
                    onSearchChange={setSearchTerm} // Pass setSearchTerm
                />
            )}

            {currentView === 'sectionList' && selectedSection && (
                <SectionListView
                    sectionName={selectedSection.name}
                    sectionId={selectedSection.id}
                    onBack={handleBackToHome}
                    onItemClick={handleItemClick}
                    items={filteredSectionItems} // Use filtered items here
                    onAddItem={(newItem) => handleAddItem(selectedSection.id, newItem)}
                />
            )}

            {currentView === 'itemView' && selectedSection && selectedItem && (
                <SectionView
                    sectionName={selectedSection.name}
                    sectionId={selectedSection.id}
                    item={selectedItem}
                    onBack={handleBackToSectionList}
                    onUpdateItem={(updatedItem) => handleUpdateItem(selectedSection.id, updatedItem)}
                    onDeleteItem={(itemId) => handleDeleteItem(selectedSection.id, itemId)}
                    onAddDonor={handleAddDonor}
                    onDeleteDonor={handleDeleteDonor}
                />
            )}

            {/* Salou Floating Icon */}
            <div
                style={{ ...styles.salouIcon, ...(isSalouChatVisible ? styles.salouIconHover : {}) }} // Apply hover style when chat is open too
                onClick={toggleSalouChat}
                onMouseEnter={(e) => Object.assign(e.currentTarget.style, styles.salouIconHover)}
                onMouseLeave={(e) => Object.assign(e.currentTarget.style, styles.salouIcon)}
                aria-label="مساعد سالو"
                tabIndex={0}
                role="button"
            >
                <SalouAvatar status={salouStatus} />
            </div>

            {/* Salou Chatbox - Rendered but visibility controlled by state and CSS class */}
            {isSalouChatVisible && (
                <SalouChatbot
                    onSendMessage={handleSalouSendMessage}
                    messages={salouMessages}
                    salouStatus={salouStatus}
                    currentInputTranscription={currentInputTranscription}
                    isMicActive={isMicActive}
                    isCallActive={isCallActive}
                    isCameraActive={isCameraActive}
                    isMuted={isMuted}
                    onToggleMic={handleToggleMic}
                    onToggleCall={handleToggleCall}
                    onToggleCamera={handleToggleCamera}
                    onToggleMute={handleToggleMute}
                    onCloseChat={() => setIsSalouChatVisible(false)}
                    userVideoRef={userVideoRef}
                />
            )}

            {/* Hidden canvas for video frame processing */}
            <canvas ref={canvasRef} style={{ display: 'none' }}></canvas>
        </div>
    );
};

// Mount the App to the DOM
const root = ReactDOM.createRoot(document.getElementById('salou-root')!);
root.render(<App />);