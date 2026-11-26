import React, { useState } from 'react';
import { MessageCircle, Check, Copy, ExternalLink, X } from 'lucide-react';
import {
  createWhatsAppDirectUsernameUrl,
  createWhatsAppUrl,
  generateCollectionMessage,
  generateReminderMessage,
  isWhatsAppUsername,
  matchesClientContact,
  ServiceItemSummary,
} from '../../utils/whatsapp';
import { Service } from '../../types';

interface WhatsAppButtonProps {
  nombre: string;
  plataforma: string;
  fecha: string;
  valor: number;
  telefono: string;
  type?: 'collection' | 'reminder';
  onSent?: () => void;
  className?: string;
  clienteId?: string;
  allServices?: Service[];
  clientServices?: ServiceItemSummary[];
}

function copyTextToClipboard(text: string): boolean {
  try {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.setAttribute('readonly', '');
    textArea.style.position = 'fixed';
    textArea.style.left = '-9999px';
    textArea.style.top = '-9999px';
    textArea.style.opacity = '0';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const successful = document.execCommand('copy');
    document.body.removeChild(textArea);
    if (successful) return true;
  } catch {
    // fallback a navigator.clipboard
  }

  try {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback
  }

  return false;
}

export const WhatsAppButton: React.FC<WhatsAppButtonProps> = ({
  nombre,
  plataforma,
  fecha,
  valor,
  telefono,
  type = 'collection',
  onSent,
  className = '',
  clienteId,
  allServices,
  clientServices,
}) => {
  const [copied, setCopied] = useState(false);
  const [showUsernameModal, setShowUsernameModal] = useState(false);
  const [copiedUserModal, setCopiedUserModal] = useState(false);
  const [copiedMsgModal, setCopiedMsgModal] = useState(false);

  // Determinar los servicios activos a considerar para este cliente
  let resolvedServices: ServiceItemSummary[] | undefined = clientServices;

  if (!resolvedServices && allServices && allServices.length > 0) {
    const matched = allServices.filter(
      (s) =>
        s.estado !== 'CANCELADO' &&
        matchesClientContact(s, { clienteId, telefono, nombre })
    );

    if (matched.length > 0) {
      resolvedServices = matched;
    }
  }

  const buildMessage = () =>
    type === 'reminder'
      ? generateReminderMessage({
          nombre,
          plataforma,
          fecha,
          valor,
          telefono,
          servicios: resolvedServices,
        })
      : generateCollectionMessage({
          nombre,
          plataforma,
          fecha,
          valor,
          telefono,
          servicios: resolvedServices,
        });

  const openWhatsAppLink = (url: string) => {
    if (url.startsWith('whatsapp://')) {
      window.location.href = url;
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();

    const cleanContact = (telefono || '').trim();
    const isUser = isWhatsAppUsername(cleanContact);

    // Si es un username (@usuario), copiarlo y abrir el modal con las opciones
    // (evita redirecciones fallidas en iOS y permite copiar mensaje o usar wa.me/usuario)
    if (isUser) {
      copyTextToClipboard(cleanContact);
      setCopied(true);
      setCopiedUserModal(true);
      setCopiedMsgModal(false);
      setShowUsernameModal(true);
      setTimeout(() => setCopied(false), 3500);
      return;
    }

    const msg = buildMessage();
    const url = createWhatsAppUrl(telefono, msg);
    openWhatsAppLink(url);

    if (onSent) {
      onSent();
    }
  };

  const servicesCount = resolvedServices ? resolvedServices.length : 1;
  const cleanContact = (telefono || '').trim();
  const isUser = isWhatsAppUsername(cleanContact);

  return (
    <>
      <button
        onClick={handleClick}
        type="button"
        style={{ backgroundColor: '#4ec481' }}
        className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2.5 text-slate-950 font-bold rounded-xl shadow-md transition-all text-xs hover:brightness-105 active:scale-95 cursor-pointer ${className}`}
        title={
          isUser
            ? `Abrir WhatsApp y copiar ${cleanContact} al portapapeles`
            : servicesCount > 1
            ? `Enviar WhatsApp a ${nombre} (${servicesCount} servicios activos)`
            : `Enviar WhatsApp a ${nombre}`
        }
      >
        {copied ? (
          <>
            <Check className="w-3.5 h-3.5 text-slate-950" />
            <span className="truncate max-w-[120px]">¡{cleanContact} copiado!</span>
          </>
        ) : (
          <>
            <MessageCircle className="w-3.5 h-3.5 fill-slate-950/20" />
            <span>WhatsApp</span>
          </>
        )}
      </button>

      {showUsernameModal && isUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm"
          onClick={(e) => {
            e.stopPropagation();
            setShowUsernameModal(false);
          }}
        >
          <div
            className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-2xl text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Envío a usuario {cleanContact}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Pega <span className="text-emerald-400 font-mono">{cleanContact}</span> en el buscador de WhatsApp. Si se borra el texto al buscarlo, copia el mensaje aquí.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowUsernameModal(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
                aria-label="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => {
                  copyTextToClipboard(cleanContact);
                  setCopiedUserModal(true);
                  setTimeout(() => setCopiedUserModal(false), 2500);
                }}
                className="w-full py-2.5 px-3 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {copiedUserModal ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-400" />
                    <span>¡{cleanContact} copiado!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 text-slate-300" />
                    <span>Copiar usuario ({cleanContact})</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  const msg = buildMessage();
                  copyTextToClipboard(msg);
                  setCopiedMsgModal(true);
                  setTimeout(() => setCopiedMsgModal(false), 2500);
                }}
                className="w-full py-2.5 px-3 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {copiedMsgModal ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-400" />
                    <span>¡Mensaje copiado!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 text-slate-300" />
                    <span>Copiar mensaje de cobro</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  const url = createWhatsAppUrl(telefono, buildMessage());
                  openWhatsAppLink(url);
                  if (onSent) onSent();
                }}
                style={{ backgroundColor: '#4ec481' }}
                className="w-full py-2.5 px-3 text-slate-950 rounded-xl text-xs font-bold flex items-center justify-center gap-2 hover:brightness-105 transition-all cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Abrir WhatsApp (selector de chat)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const directUrl = createWhatsAppDirectUsernameUrl(telefono, buildMessage());
                  openWhatsAppLink(directUrl);
                  if (onSent) onSent();
                }}
                className="w-full py-2.5 px-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Abrir chat directo (wa.me/{cleanContact.replace(/^@+/, '')})</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
