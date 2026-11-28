import React, { useMemo, useRef, useState } from 'react';
import {
  MessageSquare,
  Power,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  CheckCircle2,
  XCircle,
  ArrowRight,
  Building2,
  Phone,
  Tag,
  Eye
} from 'lucide-react';
import {
  DEFAULT_WHATSAPP_CONFIG,
  DEFAULT_WHATSAPP_STEPS,
  WHATSAPP_VARIABLES_CATALOG,
  formatPhoneForWhatsApp,
  renderWhatsAppTemplate
} from '../../../utils/whatsappTemplates';

const PHASE_LABELS = {
  creation: { label: '1. Création', color: '#2563eb', bg: 'rgba(37, 99, 235, 0.12)' },
  validation: { label: '2. Validation Caisse', color: '#7c3aed', bg: 'rgba(124, 58, 237, 0.12)' },
  preparation: { label: '3. Prêt / Retrait / Livraison', color: '#d97706', bg: 'rgba(217, 119, 6, 0.12)' },
  livraison: { label: '4. Remise Finale', color: '#059669', bg: 'rgba(5, 150, 105, 0.12)' },
  paiement: { label: '5. Paiement Dette', color: '#0284c7', bg: 'rgba(2, 132, 199, 0.12)' }
};

export default function WhatsAppSettingsPanel({
  whatsappConfig,
  setWhatsappConfig,
  onSaveWhatsAppConfig
}) {
  const orderedSteps = useMemo(
    () => Object.values(whatsappConfig.steps || {}).sort((a, b) => a.order - b.order),
    [whatsappConfig.steps]
  );

  const [selectedStepId, setSelectedStepId] = useState('order_created_standard');
  const [testPhone, setTestPhone] = useState('0167987797');
  const textareaRef = useRef(null);

  const currentStep = whatsappConfig.steps?.[selectedStepId] || orderedSteps[0];

  const updateGlobalField = (field, value) => {
    setWhatsappConfig((prev) => ({
      ...prev,
      [field]: value
    }));
  };

  const updateStepField = (stepId, field, value) => {
    setWhatsappConfig((prev) => ({
      ...prev,
      steps: {
        ...prev.steps,
        [stepId]: {
          ...prev.steps[stepId],
          [field]: value
        }
      }
    }));
  };

  const handleResetStep = (stepId) => {
    const def = DEFAULT_WHATSAPP_STEPS[stepId];
    if (!def) return;
    updateStepField(stepId, 'template', def.template);
    updateStepField(stepId, 'enabled', def.enabled);
  };

  const handleResetAll = () => {
    if (!window.confirm('Réinitialiser tous les modèles et paramètres WhatsApp aux valeurs par défaut ?')) return;
    setWhatsappConfig(JSON.parse(JSON.stringify(DEFAULT_WHATSAPP_CONFIG)));
  };

  const handleInsertVariable = (varKey) => {
    const token = `{${varKey}}`;
    const el = textareaRef.current;
    const currentText = currentStep?.template || '';

    if (el && typeof el.selectionStart === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const nextText = currentText.slice(0, start) + token + currentText.slice(end);
      updateStepField(currentStep.id, 'template', nextText);
      setTimeout(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      }, 0);
    } else {
      updateStepField(currentStep.id, 'template', currentText + token);
    }
  };

  const previewVariables = useMemo(() => {
    const vars = {};
    Object.entries(WHATSAPP_VARIABLES_CATALOG).forEach(([k, meta]) => {
      vars[k] = meta.example;
    });
    vars.pressing = whatsappConfig.includeStoreName
      ? `${whatsappConfig.brandName || 'Pressing Pro'} (Cotonou Centre)`
      : (whatsappConfig.brandName || 'Pressing Pro');
    return vars;
  }, [whatsappConfig.brandName, whatsappConfig.includeStoreName]);

  const previewText = useMemo(
    () => renderWhatsAppTemplate(currentStep?.template || '', previewVariables),
    [currentStep?.template, previewVariables]
  );

  const handleTestWhatsApp = () => {
    const formatted = formatPhoneForWhatsApp(testPhone, whatsappConfig.defaultIndicatif || '229');
    if (!formatted) {
      alert('Veuillez saisir un numéro de téléphone de test valide.');
      return;
    }
    const url = `https://wa.me/${formatted}?text=${encodeURIComponent(previewText)}`;
    window.open(url, '_blank');
  };

  const enabledStepsCount = orderedSteps.filter((s) => s.enabled).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* ================================================================
          1. PARAMÈTRES GÉNÉRAUX WHATSAPP
         ================================================================ */}
      <div
        className="card"
        style={{
          borderRadius: '18px',
          padding: '1.35rem',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          display: 'flex',
          flexDirection: 'column',
          gap: '1.1rem'
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '12px',
                background: 'rgba(16, 185, 129, 0.14)',
                color: '#10b981',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <MessageSquare size={20} />
            </div>
            <div>
              <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                Configuration Générale des Messages WhatsApp
              </h4>
              <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                {enabledStepsCount}/{orderedSteps.length} étapes actives dans le flux commande (Création → Livraison)
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={handleResetAll}
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem' }}
            >
              <RotateCcw size={14} /> Tout réinitialiser
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onSaveWhatsAppConfig}
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.82rem' }}
            >
              <Save size={15} /> Enregistrer la config WhatsApp
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.9rem' }}>
          <div className="form-group" style={{ margin: 0 }}>
            <label style={{ fontWeight: 700, fontSize: '0.8rem', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.35rem' }}>
              <Building2 size={14} color="var(--primary)" /> Nom de l'enseigne ({'{pressing}'})
            </label>
            <input
              type="text"
              className="input-control"
              value={whatsappConfig.brandName}
              onChange={(e) => updateGlobalField('brandName', e.target.value)}
              placeholder="Pressing Pro"
            />
          </div>

          <div className="form-group" style={{ margin: 0 }}>
            <label style={{ fontWeight: 700, fontSize: '0.8rem', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.35rem' }}>
              <Phone size={14} color="var(--primary)" /> Indicatif téléphonique par défaut
            </label>
            <input
              type="text"
              className="input-control"
              value={whatsappConfig.defaultIndicatif}
              onChange={(e) => updateGlobalField('defaultIndicatif', e.target.value.replace(/\D/g, ''))}
              placeholder="229"
            />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
          {[
            {
              key: 'enabled',
              title: 'Activer les notifications WhatsApp',
              desc: 'Interrupteur principal pour tous les messages clients'
            },
            {
              key: 'autoOpenOnCreate',
              title: 'Ouverture auto à la création / validation',
              desc: 'Ouvre WhatsApp dès la création ou validation caisse'
            },
            {
              key: 'autoOpenOnStatusChange',
              title: 'Ouverture auto aux changements de statut',
              desc: 'Ouvre WhatsApp sur Prêt, À livrer, À récupérer, Restitué'
            },
            {
              key: 'includeStoreName',
              title: 'Inclure le nom du point de laverie',
              desc: 'Ajoute le point de vente ex: Pressing Pro (Cotonou)'
            }
          ].map((toggle) => {
            const checked = !!whatsappConfig[toggle.key];
            return (
              <label
                key={toggle.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  padding: '0.75rem 0.9rem',
                  borderRadius: '12px',
                  border: `1px solid ${checked ? 'rgba(16, 185, 129, 0.35)' : 'var(--border-color)'}`,
                  background: checked ? 'rgba(16, 185, 129, 0.06)' : 'var(--bg-body)',
                  cursor: 'pointer'
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.8rem', color: 'var(--text-primary)' }}>{toggle.title}</div>
                  <div style={{ fontSize: '0.71rem', color: 'var(--text-secondary)' }}>{toggle.desc}</div>
                </div>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => updateGlobalField(toggle.key, e.target.checked)}
                  style={{ width: '18px', height: '18px', accentColor: '#10b981', cursor: 'pointer' }}
                />
              </label>
            );
          })}
        </div>
      </div>

      {/* ================================================================
          2. PARCOURS DU FLUX COMMANDE -> LIVRAISON & ÉDITEUR DE MODÈLE
         ================================================================ */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(290px, 360px) 1fr', gap: '1.25rem', alignItems: 'start' }}>
        {/* COLONNE GAUCHE : LISTE DES ÉTAPES DU FLOW */}
        <div
          className="card"
          style={{
            borderRadius: '18px',
            padding: '1.1rem',
            background: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.6rem'
          }}
        >
          <div style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <ArrowRight size={15} color="var(--primary)" /> Étapes déclenchant un message
          </div>

          {orderedSteps.map((step) => {
            const isSelected = currentStep?.id === step.id;
            const phase = PHASE_LABELS[step.phase] || PHASE_LABELS.creation;
            return (
              <div
                key={step.id}
                onClick={() => setSelectedStepId(step.id)}
                style={{
                  padding: '0.75rem 0.85rem',
                  borderRadius: '12px',
                  border: `1.5px solid ${isSelected ? 'var(--primary)' : 'var(--border-color)'}`,
                  background: isSelected ? 'rgba(0, 44, 247, 0.06)' : 'var(--bg-body)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.35rem',
                  transition: 'all 0.15s ease'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                  <span
                    style={{
                      fontSize: '0.67rem',
                      fontWeight: 700,
                      padding: '0.15rem 0.45rem',
                      borderRadius: '6px',
                      background: phase.bg,
                      color: phase.color
                    }}
                  >
                    {step.statusBadge}
                  </span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.25rem',
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      color: step.enabled && whatsappConfig.enabled ? '#059669' : '#94a3b8'
                    }}
                  >
                    {step.enabled && whatsappConfig.enabled ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                    {step.enabled ? 'Actif' : 'Inactif'}
                  </span>
                </div>
                <div style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--text-primary)' }}>
                  {step.order}. {step.label}
                </div>
              </div>
            );
          })}
        </div>

        {/* COLONNE DROITE : ÉDITEUR + VARIABLES + APERÇU EN DIRECT */}
        {currentStep && (
          <div
            className="card"
            style={{
              borderRadius: '18px',
              padding: '1.35rem',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              display: 'flex',
              flexDirection: 'column',
              gap: '1rem'
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.75rem' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {currentStep.order}. {currentStep.label}
                  </h4>
                  <span className="badge" style={{ fontSize: '0.7rem', background: 'rgba(0, 44, 247, 0.1)', color: 'var(--primary)' }}>
                    {currentStep.statusBadge}
                  </span>
                </div>
                <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                  {currentStep.triggerDescription}
                </p>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => handleResetStep(currentStep.id)}
                  style={{ fontSize: '0.76rem', padding: '0.4rem 0.7rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}
                >
                  <RotateCcw size={13} /> Réinitialiser
                </button>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                    padding: '0.42rem 0.75rem',
                    borderRadius: '10px',
                    border: `1px solid ${currentStep.enabled ? 'rgba(16, 185, 129, 0.4)' : 'var(--border-color)'}`,
                    background: currentStep.enabled ? 'rgba(16, 185, 129, 0.1)' : 'var(--bg-body)',
                    cursor: 'pointer',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    color: currentStep.enabled ? '#059669' : 'var(--text-secondary)'
                  }}
                >
                  <Power size={14} />
                  {currentStep.enabled ? 'Étape activée' : 'Étape désactivée'}
                  <input
                    type="checkbox"
                    checked={!!currentStep.enabled}
                    onChange={(e) => updateStepField(currentStep.id, 'enabled', e.target.checked)}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>
            </div>

            {/* VARIABLES DYNAMIQUES CLIQUABLES */}
            <div>
              <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.45rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <Tag size={14} color="var(--primary)" /> Variables disponibles (cliquer pour insérer) :
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                {(currentStep.availableVars || []).map((varKey) => {
                  const meta = WHATSAPP_VARIABLES_CATALOG[varKey];
                  return (
                    <button
                      key={varKey}
                      type="button"
                      onClick={() => handleInsertVariable(varKey)}
                      title={meta ? `${meta.label} (ex: ${meta.example})` : varKey}
                      style={{
                        border: '1px solid var(--border-color)',
                        background: 'var(--bg-body)',
                        color: 'var(--text-primary)',
                        borderRadius: '8px',
                        padding: '0.28rem 0.55rem',
                        fontSize: '0.73rem',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      <span style={{ color: 'var(--primary)', fontWeight: 700 }}>{`{${varKey}}`}</span>
                      {meta ? <span style={{ color: 'var(--text-secondary)', marginLeft: '0.3rem' }}>· {meta.label}</span> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* ZONE D'ÉDITION DU MODÈLE */}
            <div className="form-group" style={{ margin: 0 }}>
              <label style={{ fontWeight: 700, fontSize: '0.8rem', color: 'var(--text-primary)', marginBottom: '0.35rem', display: 'block' }}>
                Modèle du message WhatsApp
              </label>
              <textarea
                ref={textareaRef}
                rows={7}
                className="input-control"
                value={currentStep.template}
                onChange={(e) => updateStepField(currentStep.id, 'template', e.target.value)}
                style={{ width: '100%', fontFamily: 'inherit', lineHeight: 1.5, resize: 'vertical' }}
              />
            </div>

            {/* APERÇU EN DIRECT + ENVOI DE TEST */}
            <div
              style={{
                borderRadius: '14px',
                padding: '1rem',
                background: 'rgba(16, 185, 129, 0.06)',
                border: '1px solid rgba(16, 185, 129, 0.25)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.75rem'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#059669', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Eye size={14} /> Aperçu du message client
                </span>
                <span style={{ fontSize: '0.71rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                  <Sparkles size={12} /> Données simulées en temps réel
                </span>
              </div>

              <div
                style={{
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '12px',
                  padding: '0.85rem 1rem',
                  fontSize: '0.82rem',
                  color: 'var(--text-primary)',
                  whiteSpace: 'pre-wrap',
                  lineHeight: 1.55
                }}
              >
                {previewText}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="input-control"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="Numéro de test (ex: 0167987797)"
                  style={{ maxWidth: '240px' }}
                />
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={handleTestWhatsApp}
                  style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem' }}
                >
                  <Send size={14} /> Tester sur WhatsApp
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
