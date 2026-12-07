/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Input, Message, Modal, Spin, Tooltip } from '@arco-design/web-react';
import { Briefcase, CheckOne, Key, Lock, Logout, Save, Shield, User, Wallet } from '@icon-park/react';
import { useAuth } from '@/renderer/hooks/context/AuthContext';
import {
  changeSupabasePassword,
  fetchTomProfile,
  updateTomProfile,
  type TomProfile,
} from '@/renderer/services/supabaseAuth';
import { TomCoinIcon } from '@/renderer/components/layout/Titlebar/TomBalanceWidget';
import TomWalletModal from '@/renderer/components/layout/Titlebar/TomWalletModal';
import styles from './AccountPage.module.css';
import type {CloudDeviceNativeStatus,CloudDeviceAssignment,CloudDeviceDecision,CloudRecordKind,CloudWorkspaceRecord} from '@/common/types/platform/electron';

export const AccountPage: React.FC = () => {
  const navigate = useNavigate();
  const { user, ready, logout } = useAuth();

  const [profile, setProfile] = useState<TomProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const activeAbortRef = useRef<AbortController | null>(null);

  // Form states
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Password states
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  // Wallet modal state
    const [walletModalVisible, setWalletModalVisible] = useState(false);
  const [cloudDevice,setCloudDevice]=useState<CloudDeviceNativeStatus|null>(null);
    const [cloudBusy,setCloudBusy]=useState(false);
  const [cloudInbox,setCloudInbox]=useState<CloudDeviceAssignment[]>([]);
    const [cloudResult,setCloudResult]=useState<Record<string,string>>({});
  const [workspaceKind,setWorkspaceKind]=useState<CloudRecordKind>('note');
  const [cloudRecords,setCloudRecords]=useState<CloudWorkspaceRecord[]>([]);
  const [workspaceDraft,setWorkspaceDraft]=useState('');
  const [workspaceEdits,setWorkspaceEdits]=useState<Record<string,string>>({});

  const loadData = useCallback(async () => {
    if (!user?.id) {
      if (isMountedRef.current) setLoadingProfile(false);
      return;
    }
    if (isMountedRef.current) {
      setLoadingProfile(true);
      setProfileError(null);
    }

    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    try {
      const data = await fetchTomProfile(user.id, undefined, {
        signal: controller.signal,
        timeoutMs: 5000,
      });
      if (isMountedRef.current) {
        if (data) {
          setProfile(data);
          setFullName(data.full_name || '');
          setCompanyName(data.company_name || '');
          setProfileError(null);
        } else {
          setProfileError('Không thể tải dữ liệu hồ sơ từ máy chủ.');
        }
      }
    } catch (err) {
      if (isMountedRef.current && (err as Error)?.name !== 'AbortError') {
        setProfileError((err as Error)?.message || 'Lỗi mạng khi kết nối hồ sơ.');
      }
    } finally {
      if (isMountedRef.current) {
        setLoadingProfile(false);
      }
    }
  }, [user?.id]);

  useEffect(() => {
    isMountedRef.current = true;
    if (ready) {
      if (user?.id) {
        void loadData();
      } else {
        setLoadingProfile(false);
      }
    }
    return () => {
      isMountedRef.current = false;
      activeAbortRef.current?.abort();
    };
  }, [loadData, ready, user?.id]);

  const accountInitial = useMemo(() => {
  const raw = (fullName || user?.username || 'Tomny').trim();
    return raw[0]?.toUpperCase() || 'T';
  }, [fullName, user?.username]);

  const tier = profile?.tier || 'free';
  const role = profile?.role || 'member';
  const balance = profile?.balance_tom ?? 5.0;

  const handleSaveProfile = async () => {
    if (!user?.id) return;
    setSavingProfile(true);
    try {
      const res = await updateTomProfile(user.id, {
        full_name: fullName.trim(),
        company_name: companyName.trim(),
      });
      if (res.success) {
        Message.success('Cập nhật thông tin hồ sơ thành công!');
        void loadData();
      } else {
        Message.error(res.message || 'Cập nhật thất bại.');
      }
    } catch {
      Message.error('Có lỗi xảy ra khi lưu thông tin.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async () => {
    if (!newPassword) {
      Message.warning('Vui lòng nhập mật khẩu mới.');
      return;
    }
    if (newPassword.length < 6) {
      Message.warning('Mật khẩu mới phải có tối thiểu 6 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      Message.warning('Mật khẩu xác nhận không khớp.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await changeSupabasePassword(newPassword);
      if (res.success) {
        Message.success(res.message);
        setNewPassword('');
        setConfirmPassword('');
      } else {
        Message.error(res.message);
      }
    } catch {
      Message.error('Không thể cập nhật mật khẩu.');
    } finally {
      setSavingPassword(false);
    }
  };

    useEffect(()=>{
    let active=true;
        setCloudDevice(null);setCloudInbox([]);setCloudResult({});setCloudRecords([]);setWorkspaceDraft('');setWorkspaceEdits({});setWorkspaceKind('note');
    if(user?.id){
      const refresh=():void=>{void window.electronAPI?.accountSession?.cloudDeviceStatus?.().then(value=>{if(active)setCloudDevice(value);}).catch(()=>{});};
      refresh();const timer=setInterval(refresh,15000);
      return ()=>{active=false;clearInterval(timer);};
    }
    return ()=>{active=false;};
  },[user?.id]);
  const toggleCloudDevice=(enable:boolean)=>{
    Modal.confirm({
      title:enable?'Kết nối Desktop với Tomny Cloud?':'Ngắt kết nối Desktop?',
      content:enable?'Cloud sẽ lưu tên thiết bị và trạng thái online. Không tự tải file hoặc cấp quyền điều khiển máy.':'Thu hồi quyền thiết bị trên Cloud. Kết nối cục bộ không bị ảnh hưởng.',
      onOk:async()=>{
        const api=window.electronAPI?.accountSession;
        setCloudBusy(true);
        try{const result=enable?await api?.cloudDeviceEnable?.():await api?.cloudDeviceDisable?.();if(!result||result.enabled!==enable)throw Error('Cloud unavailable');setCloudDevice(result);Message.success(enable?'Đã đăng ký thiết bị.':'Đã ngắt kết nối.');}
        catch{Message.error('Không thể kết nối Cloud. Kiểm tra tài khoản và cấu hình máy chủ.');}
        finally{setCloudBusy(false);}
      },
    });
  };
    const refreshInbox=async()=>{
    const value=await window.electronAPI?.accountSession?.cloudDeviceInbox?.();
    if(value)setCloudInbox(value);
  };
  const decideAssignment=(item:CloudDeviceAssignment,action:CloudDeviceDecision['action'])=>{
    Modal.confirm({title:action==='accept'?'Nhận nhiệm vụ?':action==='decline'?'Từ chối nhiệm vụ?':'Gửi kết quả về Cloud?',content:action==='accept'?'Chỉ nhận nhiệm vụ thủ công, không tự thực thi lệnh.':action==='complete'?'Nội dung kết quả sẽ được lưu trên Cloud.':'Nhiệm vụ sẽ bị từ chối.',onOk:async()=>{
      setCloudBusy(true);
      try{
        const response=await window.electronAPI?.accountSession?.cloudDeviceDecide?.({id:item.id,action,...(action==='complete'?{result:cloudResult[item.id]||''}:{})});
        if(!response?.ok)throw Error('Cloud unavailable');
        setCloudResult({});await refreshInbox();
      }catch{Message.error('Không thể cập nhật nhiệm vụ Cloud.');}finally{setCloudBusy(false);}
    }});
  };
    const refreshWorkspace=async(kind:CloudRecordKind)=>{
    const items=await window.electronAPI?.accountSession?.cloudWorkspaceList?.(kind);
    if(!items)throw Error('Cloud unavailable');
    setCloudRecords(items);setWorkspaceEdits({});
  };
  const saveWorkspace=(record?:CloudWorkspaceRecord)=>{
    const content=record?(workspaceEdits[record.id]??record.content):workspaceDraft;
    Modal.confirm({title:'Lưu bản ghi vào Cloud?',content:'Dữ liệu sẽ được chia sẻ với Web và iOS cùng tài khoản. Không đưa khóa API hoặc mật khẩu vào nội dung.',onOk:async()=>{
      setCloudBusy(true);
      try{const result=await window.electronAPI?.accountSession?.cloudWorkspaceSave?.({kind:workspaceKind,revision:record?.revision??0,...(record?{id:record.id}:{}),content});if(!result)throw Error('Cloud unavailable');setWorkspaceDraft('');await refreshWorkspace(workspaceKind);}
      catch{Message.error('Không lưu được. Có thể bản ghi đã thay đổi trên thiết bị khác; hãy tải lại.');}finally{setCloudBusy(false);}
    }});
  };
  const removeWorkspace=(record:CloudWorkspaceRecord)=>{
    Modal.confirm({title:'Xóa bản ghi Cloud?',content:'Bản ghi sẽ biến mất trên các thiết bị cùng tài khoản sau khi tải lại.',onOk:async()=>{
      setCloudBusy(true);
      try{const response=await window.electronAPI?.accountSession?.cloudWorkspaceDelete?.({kind:record.kind,id:record.id,revision:record.revision});if(!response?.ok)throw Error('Cloud unavailable');await refreshWorkspace(workspaceKind);}
      catch{Message.error('Không xóa được. Hãy tải lại dữ liệu.');}finally{setCloudBusy(false);}
    }});
  };
  const handleLogout = async () => {
    await logout();
    void navigate('/login', { replace: true });
  };

  return (
    <div className={styles.container}>
      {/* Header */}
      <div className={styles.header}>
        <h1 className={styles.title}>
          <User theme='outline' size={28} />
          <span>Hồ sơ & Tài khoản người dùng</span>
        </h1>
        <p className={styles.subtitle}>
          Quản lý thông tin định danh, cấp bậc tài khoản, bảo mật và phân quyền hệ thống.
        </p>
      </div>

      {/* Main Profile & Tier Banner */}
      <div className={styles.profileCard}>
        <div className={styles.avatarWrapper}>
          <div className={styles.avatar}>{accountInitial}</div>
        </div>

        <div className={styles.infoCol}>
          <div className={styles.nameRow}>
              <span className={styles.displayName}>{fullName || user?.username || 'Người dùng Tomny'}</span>

            {/* Badges */}
            <div className={styles.badgesRow}>
              {/* Tier Badge */}
              <Tooltip
                content={
                  tier === 'enterprise'
                    ? 'Gói Doanh nghiệp: Toàn bộ tính năng mở rộng & tài nguyên chuyên dụng'
                    : tier === 'pro'
                      ? 'Gói Pro: Tăng tốc Agent, ưu tiên mô hình AI & toàn quyền Package Store'
                      : 'Gói Miễn phí: Mô hình tiêu chuẩn & 5.00 TOM khởi tạo'
                }
              >
                <span
                  className={`${styles.tierBadge} ${
                    tier === 'enterprise' ? styles.tierEnterprise : tier === 'pro' ? styles.tierPro : styles.tierFree
                  }`}
                >
                  {tier}
                </span>
              </Tooltip>

              {/* Role Badge */}
              <Tooltip
                content={
                  role === 'admin'
                    ? 'Vai trò Quản trị viên: Toàn quyền cấu hình, bảo mật và quản trị toàn hệ thống'
                    : role === 'manager'
                      ? 'Vai trò Quản lý: Quản lý workspace, dự án và điều phối tác vụ'
                      : 'Vai trò Thành viên: Sử dụng các tính năng và công cụ AI'
                }
              >
                <span
                  className={`${styles.roleBadge} ${
                    role === 'admin' ? styles.roleAdmin : role === 'manager' ? styles.roleManager : styles.roleMember
                  }`}
                >
                  {role}
                </span>
              </Tooltip>
            </div>
          </div>

          <div className={styles.emailRow}>
            <span>{user?.email || 'Chưa liên kết email'}</span>
            <span style={{ opacity: 0.4 }}>•</span>
            <span>ID: {user?.id?.slice(0, 8)}...</span>
          </div>
        </div>

        {/* Quick Actions */}
        <div style={{ display: 'flex', gap: '8px' }}>
          <Button
            type='outline'
            size='small'
            icon={<Wallet theme='outline' size={14} />}
            onClick={() => setWalletModalVisible(true)}
            style={{ borderRadius: '8px' }}
          >
            Ví TOM ({balance.toFixed(2)})
          </Button>
          <Button
            type='secondary'
            status='danger'
            size='small'
            icon={<Logout theme='outline' size={14} />}
            data-tomny-guide='account.sign_out'
            onClick={handleLogout}
            style={{ borderRadius: '8px' }}
          >
            Đăng xuất
          </Button>
        </div>
      </div>

      {/* Grid of Sections */}
      <div className={styles.grid}>
                <div className={styles.sectionCard}>
          <h2 className={styles.sectionTitle}><Shield theme='outline' size={18}/><span>Tomny Cloud</span></h2>
          <p>{!cloudDevice?.configured?'Cloud chưa được cấu hình cho bản này.':cloudDevice.enabled?(cloudDevice.online?'Thiết bị đã kết nối · Online':'Thiết bị đã đăng ký · Offline hoặc đang kết nối'):'Thiết bị chưa đăng ký Cloud.'}</p>
          <Button type='primary' loading={cloudBusy} disabled={!cloudDevice?.configured} onClick={()=>toggleCloudDevice(!cloudDevice?.enabled)}>{cloudDevice?.enabled?'Ngắt kết nối':'Đăng ký thiết bị'}</Button>
                    {cloudDevice?.enabled&&<div>
            <Button loading={cloudBusy} onClick={async()=>{
              setCloudBusy(true);
              try {
                const api=window.electronAPI?.accountSession;
                const status=cloudDevice.localAgentEnabled?await api?.localAgentDisable?.():await api?.localAgentEnable?.();
                if(!status)throw Error();
                setCloudDevice(status);
              } catch {Message.error('Không cập nhật được kênh Agent Local.');}
              finally {setCloudBusy(false);}
            }}>{cloudDevice.localAgentEnabled?'Tắt kênh Agent Local':'Cho phép Agent Local nhận việc (chỉ đọc)'}</Button>
            <Button loading={cloudBusy} onClick={()=>void refreshInbox().catch(()=>Message.error('Không tải được nhiệm vụ.'))}>Xem nhiệm vụ thủ công cũ</Button>
            {cloudInbox.map(item=><div key={item.id} style={{padding:'12px 0',borderBottom:'1px solid var(--color-border)'}}>
              <p>{item.title}</p><p>{item.state==='queued'?'Chờ xác nhận':'Đã nhận'}</p>
              {item.state==='queued'?<><Button disabled={cloudBusy} onClick={()=>decideAssignment(item,'accept')}>Nhận</Button> <Button disabled={cloudBusy} onClick={()=>decideAssignment(item,'decline')}>Từ chối</Button></>:<><Input.TextArea maxLength={4000} value={cloudResult[item.id]||''} onChange={value=>setCloudResult(prev=>({...prev,[item.id]:value}))} placeholder='Kết quả thực hiện thủ công'/><Button disabled={cloudBusy||!cloudResult[item.id]?.trim()} onClick={()=>decideAssignment(item,'complete')}>Gửi kết quả</Button></>}
            </div>)}
          </div>}
        </div>
                  {cloudDevice?.configured&&<div style={{marginTop:16}}>
            <h3>Cloud Workspace</h3><p>Chia sẻ bản ghi chủ động; không tự tải lên dữ liệu cục bộ. Hiển thị tối đa 100 bản ghi mới nhất mỗi loại.</p>
            <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
              {(['note','memory','knowledge','chat','settings','harness','skill'] as const).map(kind=><Button key={kind} type={kind===workspaceKind?'primary':'secondary'} disabled={cloudBusy} onClick={()=>{setWorkspaceKind(kind);setCloudRecords([]);setWorkspaceDraft('');setWorkspaceEdits({});}}>{kind}</Button>)}
            </div>
            <Button disabled={cloudBusy} onClick={()=>{setCloudBusy(true);void refreshWorkspace(workspaceKind).catch(()=>Message.error('Không tải được Cloud Workspace.')).finally(()=>setCloudBusy(false));}}>Tải bản ghi</Button>
            <Input.TextArea value={workspaceDraft} maxLength={10000} onChange={setWorkspaceDraft} placeholder='Nội dung bản ghi mới'/>
            <Button disabled={cloudBusy||!workspaceDraft.trim()} onClick={()=>saveWorkspace()}>Lưu bản ghi mới</Button>
            {cloudRecords.map(record=><div key={record.id} style={{padding:'12px 0'}}>
              <p>Phiên bản {record.revision}</p><Input.TextArea maxLength={10000} value={workspaceEdits[record.id]??record.content} onChange={value=>setWorkspaceEdits(old=>({...old,[record.id]:value}))}/>
              <Button disabled={cloudBusy||!workspaceEdits[record.id]?.trim()} onClick={()=>saveWorkspace(record)}>Lưu thay đổi</Button> <Button disabled={cloudBusy} onClick={()=>removeWorkspace(record)}>Xóa</Button>
            </div>)}
          </div>}
        {/* Section 1: Edit Profile */}
        <div className={styles.sectionCard}>
          <h2 className={styles.sectionTitle}>
            <Briefcase theme='outline' size={18} />
            <span>Thông tin cá nhân & Doanh nghiệp</span>
          </h2>

          <Spin loading={loadingProfile} style={{ width: '100%' }}>
            {profileError && !loadingProfile && (
              <div
                style={{
                  marginBottom: 16,
                  padding: '8px 12px',
                  borderRadius: 8,
                  background: 'rgba(239, 68, 68, 0.1)',
                  color: '#ef4444',
                  fontSize: 12,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span>{profileError}</span>
                <Button size='mini' type='text' status='danger' onClick={() => void loadData()}>
                  Thử lại
                </Button>
              </div>
            )}
            <div className={styles.formItem}>
              <label className={styles.label}>Họ và tên hiển thị (full_name)</label>
              <Input
                prefix={<User theme='outline' size={14} />}
                placeholder='Nhập họ và tên đầy đủ của bạn'
                value={fullName}
                onChange={setFullName}
                allowClear
              />
            </div>

            <div className={styles.formItem}>
              <label className={styles.label}>Tên công ty / Tổ chức (company_name)</label>
              <Input
                prefix={<Briefcase theme='outline' size={14} />}
              placeholder='Ví dụ: Tomny AI Corp, Đại học NTT...'
                value={companyName}
                onChange={setCompanyName}
                allowClear
              />
            </div>

            <div style={{ marginTop: '20px' }}>
              <Button
                type='primary'
                icon={<Save theme='outline' size={14} />}
                loading={savingProfile}
                onClick={handleSaveProfile}
                style={{ borderRadius: '8px', width: '100%' }}
              >
                Lưu thông tin hồ sơ
              </Button>
            </div>
          </Spin>
        </div>

        {/* Section 2: Change Password */}
        <div className={styles.sectionCard}>
          <h2 className={styles.sectionTitle}>
            <Lock theme='outline' size={18} />
            <span>Đổi mật khẩu tài khoản</span>
          </h2>

          <div className={styles.formItem}>
            <label className={styles.label}>Mật khẩu mới</label>
            <Input.Password
              prefix={<Key theme='outline' size={14} />}
              placeholder='Tối thiểu 6 ký tự'
              value={newPassword}
              onChange={setNewPassword}
            />
          </div>

          <div className={styles.formItem}>
            <label className={styles.label}>Xác nhận mật khẩu mới</label>
            <Input.Password
              prefix={<CheckOne theme='outline' size={14} />}
              placeholder='Nhập lại mật khẩu mới'
              value={confirmPassword}
              onChange={setConfirmPassword}
            />
          </div>

          <div style={{ marginTop: '20px' }}>
            <Button
              type='outline'
              icon={<Shield theme='outline' size={14} />}
              loading={savingPassword}
              onClick={handleChangePassword}
              style={{ borderRadius: '8px', width: '100%' }}
            >
              Cập nhật mật khẩu mới
            </Button>
          </div>
        </div>

        {/* Section 3: TOM Wallet Overview */}
        <div className={styles.sectionCard} style={{ gridColumn: '1 / -1' }}>
          <h2 className={styles.sectionTitle}>
            <Wallet theme='outline' size={18} />
            <span>Tổng quan Ví TOM & Hạn mức</span>
          </h2>

          <div className={styles.walletBanner}>
            <div className={styles.walletInfo}>
              <span style={{ fontSize: '13px', color: '#cbd5e1' }}>Số dư khả dụng</span>
              <div className={styles.walletAmount}>
                <TomCoinIcon size={22} />
                <span>{balance.toFixed(2)} TOM</span>
              </div>
              <span className={styles.walletEquivalent}>
                Tương đương ${balance.toFixed(2)} USD (Tỷ giá 1 TOM = $1.00 USD)
              </span>
            </div>

            <Button
              type='primary'
              size='large'
              icon={<Wallet theme='outline' size={16} />}
              onClick={() => setWalletModalVisible(true)}
              style={{
                borderRadius: '10px',
                background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                border: 'none',
                fontWeight: 600,
              }}
            >
              Quản lý Ví & Lịch sử Giao dịch
            </Button>
          </div>
        </div>
      </div>

      {/* Wallet & Transactions Modal */}
      <TomWalletModal
        visible={walletModalVisible}
        onClose={() => {
          setWalletModalVisible(false);
          void loadData();
        }}
      />
    </div>
  );
};

export default AccountPage;
