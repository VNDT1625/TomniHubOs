/**
 * @license
 * Copyright 2025-2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { changeLanguage } from '@/renderer/services/i18n';
import AppLoader from '@renderer/components/layout/AppLoader';
import WindowControls from '@renderer/components/layout/WindowControls';
import { useAuth } from '@/renderer/hooks/context/AuthContext';

import { isMacOS } from '@/renderer/utils/platform';
import loginLogo from '@renderer/assets/logos/brand/app.png';
import './LoginPage.css';
import type { AuthErrorSource } from '@/renderer/hooks/context/AuthContext';

type MessageState = {
  type: 'error' | 'success';
  text: string;
  source?: AuthErrorSource;
  endpoint?: string;
  statusCode?: number;
  rawDetails?: string;
  actionHint?: string;
};

type FormMode = 'login' | 'register' | 'forgot' | 'verifyOtp';

const REMEMBER_ME_KEY = 'rememberMe';
const REMEMBERED_USERNAME_KEY = 'rememberedUsername';
const REMEMBERED_PASSWORD_KEY = 'rememberedPassword';

const isDesktopRuntime = typeof window !== 'undefined' && Boolean(window.electronAPI);

// Simple obfuscation for stored credentials in web local storage
const obfuscate = (text: string): string => {
  const encoded = btoa(encodeURIComponent(text));
  return encoded.split('').toReversed().join('');
};

const deobfuscate = (text: string): string => {
  try {
    const reversed = text.split('').toReversed().join('');
    return decodeURIComponent(atob(reversed));
  } catch {
    return '';
  }
};

const LoginPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { status, login, register, forgotPassword, resendVerification, verifyOtp, isSupabaseConfigured } =
    useAuth();

  const [mode, setMode] = useState<FormMode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpToken, setOtpToken] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const [message, setMessage] = useState<MessageState | null>(null);
  const [loading, setLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isResending, setIsResending] = useState(false);

  const usernameRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const messageTimer = useRef<number | undefined>(undefined);

  const isDesktop =
    typeof window !== 'undefined' && Boolean((window as Window & { electronAPI?: unknown }).electronAPI);

  useEffect(() => {
    document.body.classList.add('login-page-active');
    return () => {
      document.body.classList.remove('login-page-active');
      if (messageTimer.current) {
        window.clearTimeout(messageTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (mode === 'register') {
      document.title = t('login.tabRegister');
    } else if (mode === 'forgot') {
    document.title = 'Khôi phục mật khẩu - Tomny';
    } else if (mode === 'verifyOtp') {
    document.title = 'Xác thực tài khoản - Tomny';
    } else {
      document.title = t('login.pageTitle');
    }
  }, [mode, t]);

  useEffect(() => {
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  useEffect(() => {
    const isRememberMe = localStorage.getItem(REMEMBER_ME_KEY) === 'true';
    if (isRememberMe) {
      const storedUsername = localStorage.getItem(REMEMBERED_USERNAME_KEY);
      const storedPassword = localStorage.getItem(REMEMBERED_PASSWORD_KEY);
      if (storedUsername) setUsername(deobfuscate(storedUsername));
      if (storedPassword) setPassword(deobfuscate(storedPassword));
      setRememberMe(true);
    }
    window.setTimeout(() => {
      if (usernameRef.current && !usernameRef.current.value) {
        usernameRef.current.focus();
      } else if (passwordRef.current && !passwordRef.current.value) {
        passwordRef.current.focus();
      }
    }, 100);
  }, []);

  useEffect(() => {
    if (status === 'authenticated') {
      void navigate('/guid', { replace: true });
    }
  }, [navigate, status]);

  const clearMessageLater = useCallback(() => {
    if (messageTimer.current) {
      window.clearTimeout(messageTimer.current);
    }
    messageTimer.current = window.setTimeout(() => {
      setMessage((prev) => (prev?.type === 'success' ? prev : null));
    }, 12000);
  }, []);

  const showMessage = useCallback(
    (next: MessageState) => {
      setMessage(next);
      if (next.type === 'error') {
        clearMessageLater();
      }
    },
    [clearMessageLater]
  );

  const supportedLanguages = useMemo<{ code: string; label: string }[]>(
    () => [
      { code: 'zh-CN', label: '简体中文' },
      { code: 'zh-TW', label: '繁體中文' },
      { code: 'ja-JP', label: '日本語' },
      { code: 'ko-KR', label: '한국어' },
      { code: 'tr-TR', label: 'Türkçe' },
      { code: 'uk-UA', label: 'Українська' },
      { code: 'vi-VN', label: 'Tiếng Việt' },
      { code: 'en-US', label: 'English' },
    ],
    []
  );

  const handleLanguageChange = useCallback((event: React.ChangeEvent<HTMLSelectElement>) => {
    const nextLanguage = event.target.value;
    changeLanguage(nextLanguage).catch((error: Error) => {
      console.error('Failed to change language:', error);
    });
  }, []);

  const handleForgotPassword = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const trimmed = username.trim();
      if (!trimmed || !trimmed.includes('@')) {
        showMessage({
          type: 'error',
          text: 'Vui lòng nhập địa chỉ email hợp lệ để nhận liên kết khôi phục mật khẩu.',
          source: 'validation',
          actionHint: 'Nhập đúng email bạn đã sử dụng khi đăng ký tài khoản.',
        });
        return;
      }

      setLoading(true);
      setMessage(null);

      const result = await forgotPassword(trimmed);
      if (result.success) {
        showMessage({
          type: 'success',
          text: result.message || 'Đã gửi hướng dẫn khôi phục mật khẩu vào hộp thư của bạn.',
        });
      } else {
        showMessage({
          type: 'error',
          text: result.message || 'Không thể gửi email khôi phục mật khẩu.',
          source: result.source || 'supabase',
          endpoint: result.endpoint,
          statusCode: result.statusCode,
          rawDetails: result.rawDetails,
          actionHint: result.actionHint,
        });
      }
      setLoading(false);
    },
    [forgotPassword, showMessage, username]
  );

  const handleVerifyOtp = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      const trimmedEmail = username.trim();
      const trimmedToken = otpToken.trim();

      if (!trimmedEmail) {
        showMessage({
          type: 'error',
          text: 'Vui lòng nhập địa chỉ email của bạn.',
          source: 'validation',
        });
        return;
      }
      if (!trimmedToken || trimmedToken.length < 6) {
        showMessage({
          type: 'error',
          text: 'Vui lòng nhập mã xác thực OTP 6 số được gửi trong email.',
          source: 'validation',
          actionHint: 'Kiểm tra hộp thư đến hoặc thư rác (Spam) để lấy mã xác thực.',
        });
        return;
      }

      setLoading(true);
      setMessage(null);

      const result = await verifyOtp({ email: trimmedEmail, token: trimmedToken, type: 'signup' });
      if (result.success) {
        showMessage({
          type: 'success',
          text: 'Xác thực tài khoản thành công! Đang chuyển hướng...',
        });
        window.setTimeout(() => {
          void navigate('/guid', { replace: true });
        }, 800);
      } else {
        showMessage({
          type: 'error',
          text: result.message || 'Mã xác thực không hợp lệ hoặc đã hết hạn.',
          source: result.source || 'supabase',
          endpoint: result.endpoint,
          statusCode: result.statusCode,
          rawDetails: result.rawDetails,
          actionHint: result.actionHint,
        });
      }
      setLoading(false);
    },
    [navigate, otpToken, showMessage, username, verifyOtp]
  );

  const handleResendOtp = useCallback(async () => {
    if (resendCooldown > 0 || isResending) return;
    const trimmedEmail = username.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      showMessage({
        type: 'error',
        text: 'Vui lòng nhập địa chỉ email hợp lệ trước khi gửi lại mã.',
        source: 'validation',
      });
      return;
    }

    setIsResending(true);
    const result = await resendVerification(trimmedEmail);
    if (result.success) {
      setResendCooldown(60);
      showMessage({
        type: 'success',
        text: result.message || 'Đã gửi lại email xác nhận. Vui lòng kiểm tra hộp thư.',
      });
    } else {
      showMessage({
        type: 'error',
        text: result.message || 'Không thể gửi lại email xác thực.',
        source: result.source || 'supabase',
        endpoint: result.endpoint,
        statusCode: result.statusCode,
        rawDetails: result.rawDetails,
        actionHint: result.actionHint,
      });
    }
    setIsResending(false);
  }, [isResending, resendCooldown, resendVerification, showMessage, username]);

  const handleSubmit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();

      if (mode === 'forgot') {
        await handleForgotPassword(event);
        return;
      }

      if (mode === 'verifyOtp') {
        await handleVerifyOtp(event);
        return;
      }

      const trimmedUsername = username.trim();

      if (mode === 'register') {
        if (!trimmedUsername || !password || !confirmPassword) {
          showMessage({
            type: 'error',
            text: t('login.errors.empty'),
            source: 'validation',
            actionHint: 'Vui lòng điền đầy đủ email và mật khẩu.',
          });
          return;
        }
        if (isSupabaseConfigured && !trimmedUsername.includes('@')) {
          showMessage({
            type: 'error',
            text: 'Vui lòng nhập địa chỉ email hợp lệ (ví dụ: yourname@gmail.com).',
            source: 'validation',
            actionHint: 'Hệ thống Supabase Cloud Auth yêu cầu định dạng email để tạo và quản lý tài khoản.',
          });
          return;
        }
        if (trimmedUsername.length < 3) {
          showMessage({
            type: 'error',
            text: t('login.errors.usernameLength'),
            source: 'validation',
            actionHint: 'Tên đăng nhập hoặc email phải có ít nhất 3 ký tự.',
          });
          return;
        }
        if (password.length < 6) {
          showMessage({
            type: 'error',
            text: t('login.errors.passwordLength'),
            source: 'validation',
            actionHint: 'Mật khẩu cần tối thiểu 6 ký tự để bảo đảm an toàn.',
          });
          return;
        }
        if (password !== confirmPassword) {
          showMessage({
            type: 'error',
            text: t('login.errors.passwordMismatch'),
            source: 'validation',
            actionHint: 'Hãy kiểm tra và nhập lại ô xác nhận mật khẩu cho trùng khớp.',
          });
          return;
        }

        setLoading(true);
        setMessage(null);

        const result = await register({ username: trimmedUsername, password });
        if (result.confirmationPending) {
          setMode('login');
          setPassword('');
          setConfirmPassword('');
          showMessage({ type: 'success', text: t('login.confirmationPending') });
        } else if (result.success) {
          showMessage({ type: 'success', text: t('login.registerSuccess') });
          window.setTimeout(() => {
            void navigate('/guid', { replace: true });
          }, 600);
        } else {
          showMessage({
            type: 'error',
            text: result.message ?? t('login.errors.unknown'),
            source: result.source || 'supabase',
            endpoint: result.endpoint,
            statusCode: result.statusCode,
            rawDetails: result.rawDetails,
            actionHint: result.actionHint,
          });
        }
        setLoading(false);
        return;
      }

      // Mode === 'login'
      if (!trimmedUsername || !password) {
        showMessage({
          type: 'error',
          text: t('login.errors.empty'),
          source: 'validation',
          actionHint: 'Vui lòng điền đầy đủ thông tin tài khoản và mật khẩu.',
        });
        return;
      }

      setLoading(true);
      setMessage(null);

      const result = await login({ username: trimmedUsername, password, remember: rememberMe });

      if (result.success) {
        if (rememberMe) {
          localStorage.setItem(REMEMBER_ME_KEY, 'true');
          localStorage.setItem(REMEMBERED_USERNAME_KEY, obfuscate(trimmedUsername));
          localStorage.setItem(REMEMBERED_PASSWORD_KEY, obfuscate(password));
        } else {
          localStorage.removeItem(REMEMBER_ME_KEY);
          localStorage.removeItem(REMEMBERED_USERNAME_KEY);
          localStorage.removeItem(REMEMBERED_PASSWORD_KEY);
        }

        const successText = t('login.success');
        showMessage({ type: 'success', text: successText });

        window.setTimeout(() => {
          void navigate('/guid', { replace: true });
        }, 600);
      } else {
        const errorText = (() => {
          if (result.message) return result.message;
          switch (result.code) {
            case 'invalidCredentials':
              return t('login.errors.invalidCredentials');
            case 'tooManyAttempts':
              return t('login.errors.tooManyAttempts');
            case 'networkError':
              return t('login.errors.networkError');
            case 'serverError':
              return t('login.errors.serverError');
            case 'unknown':
            default:
              return t('login.errors.unknown');
          }
        })();

        showMessage({
          type: 'error',
          text: errorText,
          source: result.source || (isSupabaseConfigured ? 'supabase' : 'local'),
          endpoint: result.endpoint,
          statusCode: result.statusCode,
          rawDetails: result.rawDetails,
          actionHint: result.actionHint,
        });
      }

      setLoading(false);
    },
    [
      confirmPassword,
      handleForgotPassword,
      handleVerifyOtp,
      isSupabaseConfigured,
      login,
      mode,
      navigate,
      password,
      register,
      rememberMe,
      showMessage,
      t,
      username,
    ]
  );

  if (status === 'checking') {
    return <AppLoader />;
  }

  return (
    <div className='login-page'>
      {/* Top Frameless Window Bar */}
      <header className='login-page__window-bar'>
        <div className='login-page__window-title'>
                    <img className='login-page__window-logo' src={loginLogo} alt='' />
          <strong>Tomny</strong><span className='login-page__window-divider' /><span>AI Home Hub</span>
        </div>

        <div className='login-page__window-actions'>
          {/* Language Selector */}
          <div className='login-page__lang-selector'>
            <svg
              className='login-page__lang-icon'
              viewBox='0 0 24 24'
              fill='none'
              stroke='currentColor'
              strokeWidth='2'
              aria-hidden='true'
            >
              <circle cx='12' cy='12' r='10' />
              <line x1='2' y1='12' x2='22' y2='12' />
              <path d='M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' />
            </svg>
            <select
              id='lang-select'
              aria-label='Select language'
              className='login-page__lang-select'
              value={i18n.language}
              onChange={handleLanguageChange}
            >
              {supportedLanguages.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

          {/* Window Control Buttons */}
          {isDesktop && !isMacOS() ? <WindowControls /> : null}
        </div>
      </header>

            {/* Central Hub Gateway */}
      <main className='login-page__content'>
        <section className='login-page__matrix'>
          <div className='login-page__brand-header'>
            <div className='login-page__brand-title-wrap'>
              <img src={loginLogo} alt='' className='login-page__brand-logo' />
              <h1 className='login-page__brand-title'>{t('login.brand')}</h1>
            </div>
            <h2 className='login-page__hub-heading'>AI <span>Home Hub</span></h2>
            <p className='login-page__brand-tagline'>
              {t('login.hubTagline', { defaultValue: 'One workspace for AI, tools and workflows.' })}
            </p>
          </div>
          <div className='login-page__hub-stage' aria-hidden='true'>
            <svg className='login-page__hub-art' viewBox='0 0 760 500' fill='none' xmlns='http://www.w3.org/2000/svg'>
              <defs>
                <linearGradient id='hub-platform' x1='0' y1='0' x2='0' y2='1'>
                                    <stop stopColor='var(--bg-3)' />
                  <stop offset='1' stopColor='var(--bg-1)' />
                </linearGradient>
                <linearGradient id='hub-glass' x1='0' y1='0' x2='1' y2='1'>
                  <stop stopColor='var(--aou-8)' stopOpacity='.35' />
                  <stop offset='.5' stopColor='var(--aou-4)' stopOpacity='.75' />
                  <stop offset='1' stopColor='var(--aou-6)' stopOpacity='.55' />
                </linearGradient>
                <linearGradient id='hub-top' x1='0' y1='0' x2='1' y2='1'>
                  <stop stopColor='var(--aou-7)' stopOpacity='.6' />
                  <stop offset='.7' stopColor='var(--bg-1)' stopOpacity='.95' />
                  <stop offset='1' stopColor='var(--aou-3)' />
                </linearGradient>
                <radialGradient id='hub-halo'>
                  <stop stopColor='var(--brand)' stopOpacity='.28' />
                  <stop offset='1' stopColor='var(--brand)' stopOpacity='0' />
                </radialGradient>
                <filter id='hub-glow' x='-50%' y='-50%' width='200%' height='200%'>
                  <feGaussianBlur stdDeviation='6' />
                </filter>
              </defs>
              <ellipse cx='380' cy='300' rx='285' ry='185' fill='url(#hub-halo)' />
              <ellipse cx='380' cy='275' rx='268' ry='164' stroke='var(--aou-5)' strokeOpacity='.5' />
              <ellipse cx='380' cy='275' rx='235' ry='143' stroke='var(--aou-7)' strokeOpacity='.66' />
              <ellipse cx='380' cy='275' rx='210' ry='125' stroke='var(--aou-4)' strokeDasharray='3 9' />
              <path d='M380 111V44M146 200L75 169M614 200L686 169M211 393L122 446M549 393L638 446' stroke='var(--aou-6)' strokeOpacity='.6' />
              {[ [380,111], [146,200], [614,200], [211,393], [549,393], [380,439] ].map(([x,y]) => (
                <g key={`${x}-${y}`}><circle cx={x} cy={y} r='9' fill='var(--aou-7)' opacity='.45' filter='url(#hub-glow)' /><circle cx={x} cy={y} r='3.5' fill='var(--aou-8)' /></g>
              ))}
              <path d='M198 285v30c0 48 81 87 182 87s182-39 182-87v-30' fill='url(#hub-platform)' stroke='var(--aou-4)' />
              <ellipse cx='380' cy='285' rx='182' ry='87' fill='var(--bg-2)' stroke='var(--aou-4)' />
              <path d='M222 317c27 40 90 60 158 60s130-20 158-60' stroke='var(--brand)' strokeWidth='4' opacity='.32' filter='url(#hub-glow)' />
              <path d='M222 317c27 40 90 60 158 60s130-20 158-60' stroke='var(--aou-7)' strokeWidth='2' />
              <ellipse cx='380' cy='269' rx='144' ry='63' fill='var(--bg-3)' stroke='var(--aou-5)' strokeOpacity='.5' />
              <path d='M266 194v63q0 12 14 20l87 48q13 7 26 0l87-48q14-8 14-20v-63' fill='url(#hub-glass)' stroke='var(--aou-7)' strokeOpacity='.65' />
              <path d='M380 257v69' stroke='var(--aou-6)' strokeOpacity='.7' />
              <path d='M280 181l87-49q13-8 26 0l87 49q28 16 0 32l-87 49q-13 7-26 0l-87-49q-28-16 0-32z' fill='url(#hub-top)' stroke='var(--aou-7)' strokeWidth='1.6' />
              <path d='M280 213l87 49q13 7 26 0l87-49' stroke='var(--aou-7)' strokeWidth='2' />
              <ellipse cx='380' cy='277' rx='77' ry='25' fill='var(--brand)' opacity='.18' filter='url(#hub-glow)' />
              <image href={loginLogo} x='342' y='161' width='76' height='70' />
              <text x='380' y='355' textAnchor='middle' fill='var(--text-primary)' fontSize='16' fontWeight='600'>Tomny Hub Core</text>
            </svg>
            {[
              { id: 'agents', title: 'Agent Mesh', desc: t('login.hubAgents', { defaultValue: 'AI agents' }), path: 'M5 9h14v10H5zM9 9V6h6v3M9 13h.01M15 13h.01M9 16h6M3 12v4M21 12v4' },
              { id: 'workspace', title: 'Workspace', desc: t('login.hubWorkspace', { defaultValue: 'Your workspace' }), path: 'M12 3 3 8l9 5 9-5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5' },
              { id: 'remote', title: 'Remote Connect', desc: t('login.hubRemote', { defaultValue: 'Remote access' }), path: 'M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2M14 11a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2' },
              { id: 'tools', title: 'Tool Hub', desc: t('login.hubTools', { defaultValue: 'Connected tools' }), path: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z' },
              { id: 'vault', title: 'Secure Vault', desc: t('login.hubVault', { defaultValue: 'Your data' }), path: 'M12 3 4 6v6c0 5 4 8 8 10 4-2 8-5 8-10V6zM8 12l3 3 5-6' },
            ].map((node) => (
              <div className={`login-page__hub-node login-page__hub-node--${node.id}`} key={node.id}>
                <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round'>
                  <path d={node.path} />
                </svg>
                <strong>{node.title}</strong>
                <span>{node.desc}</span>
              </div>
            ))}
          </div>
        </section>

                {/* Right Column: Authentication Console */}
        <section className='login-page__console'>
          <div className='login-page__console-header'>
            <span className='login-page__identity-icon' aria-hidden='true'>
              <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round'>
                <circle cx='12' cy='8' r='4' /><path d='M4 21v-3a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v3' />
              </svg>
            </span>
            <h2 className='login-page__console-title'>
              {mode === 'login' && 'Enter the Hub'}
              {mode === 'register' && t('login.tabRegister')}
              {mode === 'forgot' && 'Khôi phục Mật khẩu'}
              {mode === 'verifyOtp' && 'Xác thực Bảo mật OTP'}
            </h2>
            <p className='login-page__console-subtitle'>
              {mode === 'login' && t('login.hubSubtitle', { defaultValue: 'Sign in to access your Home Hub.' })}
              {mode === 'register' && t('login.registerSubtitle')}
              {mode === 'forgot' && 'Nhập email để nhận liên kết thiết lập lại mật khẩu'}
              {mode === 'verifyOtp' && 'Nhập mã 6 chữ số từ email để kích hoạt tài khoản'}
            </p>

          </div>

          {/* Registration can be opened from the link below the form. */}
          {mode === 'register' && (
            <div className='login-page__tabs' role='tablist'>
              <button
                type='button'
                role='tab'
                aria-selected={false}
                className='login-page__tab'
                onClick={() => {
                  setMode('login');
                  setMessage(null);
                }}
              >
                {t('login.tabLogin')}
              </button>
              <button
                type='button'
                role='tab'
                aria-selected={mode === 'register'}
                className={`login-page__tab ${mode === 'register' ? 'login-page__tab--active' : ''}`}
                onClick={() => {
                  setMode('register');
                  setMessage(null);
                }}
              >
                {t('login.tabRegister')}
              </button>
            </div>
          )}

          {/* Subpage Back Button */}
          {(mode === 'forgot' || mode === 'verifyOtp') && (
            <div className='login-page__subpage-header'>
              <button
                type='button'
                className='login-page__back-link'
                onClick={() => {
                  setMode('login');
                  setMessage(null);
                }}
              >
                ← Quay lại Đăng nhập
              </button>
            </div>
          )}

          {/* Main Form */}
          <form className='login-page__form' onSubmit={handleSubmit}>
            <div className='login-page__form-item'>
              <label className='login-page__label' htmlFor='username'>
                {mode === 'forgot' || mode === 'verifyOtp'
                  ? 'Địa chỉ Email'
                  : isSupabaseConfigured
                    ? t('login.emailOrUsername')
                    : t('login.username')}
              </label>
              <div className='login-page__input-wrapper'>
                <svg
                  className='login-page__input-icon'
                  viewBox='0 0 24 24'
                  fill='none'
                  stroke='currentColor'
                  strokeWidth='2'
                  aria-hidden='true'
                >
                  <path d='M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' />
                  <circle cx='12' cy='7' r='4' />
                </svg>
                <input
                  ref={usernameRef}
                  id='username'
                  data-tomny-guide={mode==='login'?'account.sign_in_identity':undefined}
                  name='username'
                  className='login-page__input'
                  placeholder={
                    mode === 'forgot' || mode === 'verifyOtp'
                      ? 'Nhập email của bạn (ví dụ: name@gmail.com)'
                      : isSupabaseConfigured
                        ? t('login.emailOrUsernamePlaceholder')
                        : t('login.usernamePlaceholder')
                  }
                  autoComplete='username'
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  aria-required='true'
                />
              </div>
            </div>

            {(mode === 'login' || mode === 'register') && (
              <div className='login-page__form-item'>
                <label className='login-page__label' htmlFor='password'>
                  {t('login.password')}
                </label>
                <div className='login-page__input-wrapper'>
                  <svg
                    className='login-page__input-icon'
                    viewBox='0 0 24 24'
                    fill='none'
                    stroke='currentColor'
                    strokeWidth='2'
                    aria-hidden='true'
                  >
                    <rect x='3' y='11' width='18' height='11' rx='2' ry='2' />
                    <path d='M7 11V7a5 5 0 0 1 10 0v4' />
                  </svg>
                  <input
                    ref={passwordRef}
                    id='password'
                    name='password'
                    type={passwordVisible ? 'text' : 'password'}
                    className='login-page__input'
                    placeholder={t('login.passwordPlaceholder')}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    aria-required='true'
                  />
                  <button
                    type='button'
                    className='login-page__toggle-password'
                    onClick={() => setPasswordVisible((prev) => !prev)}
                    aria-label={passwordVisible ? t('login.hidePassword') : t('login.showPassword')}
                  >
                    <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'>
                      {passwordVisible ? (
                        <>
                          <path d='M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24' />
                          <line x1='1' y1='1' x2='23' y2='23' />
                        </>
                      ) : (
                        <>
                          <path d='M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' />
                          <circle cx='12' cy='12' r='3' />
                        </>
                      )}
                    </svg>
                  </button>
                </div>
              </div>
            )}

            {mode === 'register' && (
              <div className='login-page__form-item'>
                <label className='login-page__label' htmlFor='confirm-password'>
                  {t('login.confirmPassword')}
                </label>
                <div className='login-page__input-wrapper'>
                  <svg
                    className='login-page__input-icon'
                    viewBox='0 0 24 24'
                    fill='none'
                    stroke='currentColor'
                    strokeWidth='2'
                    aria-hidden='true'
                  >
                    <rect x='3' y='11' width='18' height='11' rx='2' ry='2' />
                    <path d='M7 11V7a5 5 0 0 1 10 0v4' />
                  </svg>
                  <input
                    id='confirm-password'
                    name='confirmPassword'
                    type={confirmPasswordVisible ? 'text' : 'password'}
                    className='login-page__input'
                    placeholder={t('login.confirmPasswordPlaceholder')}
                    autoComplete='new-password'
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    aria-required='true'
                  />
                  <button
                    type='button'
                    className='login-page__toggle-password'
                    onClick={() => setConfirmPasswordVisible((prev) => !prev)}
                    aria-label={confirmPasswordVisible ? t('login.hidePassword') : t('login.showPassword')}
                  >
                    <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2'>
                      {confirmPasswordVisible ? (
                        <>
                          <path d='M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24' />
                          <line x1='1' y1='1' x2='23' y2='23' />
                        </>
                      ) : (
                        <>
                          <path d='M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' />
                          <circle cx='12' cy='12' r='3' />
                        </>
                      )}
                    </svg>
                  </button>
                </div>
              </div>
            )}

            {mode === 'verifyOtp' && (
              <div className='login-page__form-item'>
                <div className='login-page__otp-header'>
                  <label className='login-page__label' htmlFor='otp-token'>
                    Mã xác thực (OTP 6 chữ số)
                  </label>
                  <button
                    type='button'
                    className='login-page__resend-btn'
                    disabled={resendCooldown > 0 || isResending}
                    onClick={handleResendOtp}
                  >
                    {isResending
                      ? 'Đang gửi...'
                      : resendCooldown > 0
                        ? `Gửi lại sau (${resendCooldown}s)`
                        : 'Gửi lại mã'}
                  </button>
                </div>
                <div className='login-page__input-wrapper'>
                  <svg
                    className='login-page__input-icon'
                    viewBox='0 0 24 24'
                    fill='none'
                    stroke='currentColor'
                    strokeWidth='2'
                    aria-hidden='true'
                  >
                    <rect x='3' y='11' width='18' height='11' rx='2' ry='2' />
                    <path d='M7 11V7a5 5 0 0 1 10 0v4' />
                  </svg>
                  <input
                    id='otp-token'
                    name='otp-token'
                    type='text'
                    inputMode='numeric'
                    maxLength={8}
                    className='login-page__input login-page__input--otp'
                    placeholder='123456'
                    value={otpToken}
                    onChange={(event) => setOtpToken(event.target.value)}
                    aria-required='true'
                  />
                </div>
              </div>
            )}

            {mode === 'login' && (
              <div className='login-page__form-row'>
                {!isDesktopRuntime ? (
                  <div className='login-page__checkbox'>
                    <input
                      type='checkbox'
                      id='remember-me'
                      checked={rememberMe}
                      onChange={(event) => setRememberMe(event.target.checked)}
                    />
                    <label htmlFor='remember-me'>{t('login.rememberMe')}</label>
                  </div>
                ) : (
                  <div />
                )}

                {isSupabaseConfigured && (
                  <button
                    type='button'
                    className='login-page__forgot-link'
                    onClick={() => {
                      setMode('forgot');
                      setMessage(null);
                    }}
                  >
                    Quên mật khẩu?
                  </button>
                )}
              </div>
            )}

            <button type='submit' data-tomny-guide={mode==='login'?'account.sign_in_submit':undefined} className='login-page__submit' disabled={loading}>
              {loading && (
                <svg className='login-page__spinner' viewBox='0 0 24 24' width='18' height='18'>
                  <circle
                    cx='12'
                    cy='12'
                    r='10'
                    stroke='currentColor'
                    strokeWidth='3'
                    fill='none'
                    strokeDasharray='50'
                    strokeDashoffset='25'
                    strokeLinecap='round'
                  />
                </svg>
              )}
              <span>
                {loading
                  ? 'Đang xử lý...'
                  : mode === 'register'
                    ? t('login.registerSubmit')
                    : mode === 'forgot'
                      ? 'Gửi liên kết khôi phục'
                      : mode === 'verifyOtp'
                        ? 'Xác thực & Kích hoạt'
                        : t('login.enterHub', { defaultValue: 'Enter Home Hub' })}
              </span>
            </button>

            {/* Rich Error / Success Diagnostics Box */}
            <div
              role='alert'
              aria-live='polite'
              className={`login-page__message ${message ? (message.type === 'success' ? 'login-page__message--success' : 'login-page__message--error') : ''}`}
              hidden={!message}
            >
              {message?.type === 'error' && (
                <div className='login-page__error-header'>
                  <span className='login-page__error-badge'>Lỗi</span>
                  {message.source && (
                    <span className={`login-page__error-source login-page__error-source--${message.source}`}>
                      {message.source === 'supabase' && '🌐 Supabase Cloud'}
                      {message.source === 'local' && '💻 Local System'}
                      {message.source === 'network' && '🔌 Network / Mạng'}
                      {message.source === 'validation' && '🛡️ Dữ liệu nhập'}
                    </span>
                  )}
                </div>
              )}
              <div className='login-page__message-text'>{message?.text}</div>
              {message?.actionHint && (
                <div className='login-page__error-hint'>
                  <span className='login-page__error-hint-icon' aria-hidden='true'>
                    💡
                  </span>
                  <span>{message.actionHint}</span>
                </div>
              )}
              {message?.type === 'error' &&
                (message.text.includes('chưa được xác nhận') || message.rawDetails?.includes('email_not_confirmed')) &&
                mode !== 'verifyOtp' && (
                  <div className='login-page__quick-action-wrap'>
                    <button
                      type='button'
                      className='login-page__quick-action-btn'
                      onClick={() => {
                        setMode('verifyOtp');
                        setMessage(null);
                      }}
                    >
                      🔑 Bấm vào đây để nhập mã OTP hoặc gửi lại email xác thực
                    </button>
                  </div>
                )}
              {(Boolean(message?.endpoint) || Boolean(message?.statusCode) || Boolean(message?.rawDetails)) && (
                <details className='login-page__error-details'>
                  <summary className='login-page__error-details-summary'>Chi tiết kỹ thuật (Vị trí & Mã lỗi)</summary>
                  <div className='login-page__error-details-box'>
                    {message.endpoint && (
                      <div className='login-page__error-detail-row'>
                        <span className='login-page__error-detail-label'>Vị trí (Endpoint):</span>
                        <code className='login-page__error-detail-code'>{message.endpoint}</code>
                      </div>
                    )}
                    {message.statusCode && (
                      <div className='login-page__error-detail-row'>
                        <span className='login-page__error-detail-label'>Mã phản hồi HTTP:</span>
                        <code className='login-page__error-detail-code'>{message.statusCode}</code>
                      </div>
                    )}
                    {message.rawDetails && (
                      <div className='login-page__error-detail-row'>
                        <span className='login-page__error-detail-label'>Dữ liệu chi tiết:</span>
                        <pre className='login-page__error-detail-pre'>{message.rawDetails}</pre>
                      </div>
                    )}
                  </div>
                </details>
              )}
            </div>

            {/* Bottom Switch Mode Link */}
            <div className='login-page__switch-mode'>
              {mode === 'login' ? (
                <>
                  <span>{t('login.switchToRegisterPrompt')}</span>{' '}
                  <button
                    type='button'
                    className='login-page__switch-link'
                    onClick={() => {
                      setMode('register');
                      setMessage(null);
                    }}
                  >
                    {t('login.switchToRegister')}
                  </button>
                </>
              ) : mode === 'register' ? (
                <>
                  <span>{t('login.switchToLoginPrompt')}</span>{' '}
                  <button
                    type='button'
                    className='login-page__switch-link'
                    onClick={() => {
                      setMode('login');
                      setMessage(null);
                    }}
                  >
                    {t('login.switchToLogin')}
                  </button>
                </>
              ) : (
                <button
                  type='button'
                  className='login-page__switch-link'
                  onClick={() => {
                    setMode('login');
                    setMessage(null);
                  }}
                >
                  ← Quay lại trang Đăng nhập
                </button>
              )}
            </div>
          </form>

                    <div className='login-page__footer'>
            {isSupabaseConfigured ? (
              <div className='login-page__provider-badge' title='Supabase Cloud Authentication'>
                <span className='login-page__provider-badge-dot' />
                <span>{t('login.supabaseBadge')}</span>
              </div>
            ) : <span>Tomny Account</span>}
          </div>
        </section>
      </main>
      <footer className='login-page__hub-footer'>
        {[
          ['Local-first', t('login.hubLocalNote', { defaultValue: 'Work on your device' })],
          ['Agent-ready', t('login.hubAgentNote', { defaultValue: 'AI workspace' })],
          ['Workspace', t('login.hubWorkspaceNote', { defaultValue: 'Projects and tools' })],
          ['Connected', t('login.hubConnectedNote', { defaultValue: 'Extend your workspace' })],
        ].map(([label, note]) => (
          <div key={label}><span className='login-page__footer-mark' aria-hidden='true' /><span><strong>{label}</strong><small>{note}</small></span></div>
        ))}
      </footer>
    </div>
  );
};

export default LoginPage;
