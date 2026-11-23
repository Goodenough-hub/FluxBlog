import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert,
  Button,
  Input,
  Modal,
  Popconfirm,
  Table,
  App as AntdApp,
  type TableColumnsType as ColumnsType,
} from "antd";
import { FiArrowLeft, FiCopy, FiPlus, FiTrash2 } from "react-icons/fi";
import dayjs from "dayjs";
import { useAuth } from "../hooks/useAuth";
import {
  ApiError,
  createCliToken,
  listCliTokens,
  revokeCliToken,
  type CliToken,
  type CreatedCliToken,
} from "../api/client";

function formatTime(value: string | null) {
  if (!value) return <span className="text-slate-400">—</span>;
  return dayjs(value).format("YYYY-MM-DD HH:mm");
}

// CLI 令牌管理：列出 / 新建 / 吊销个人访问令牌（PAT），供 fluxblog CLI 登录使用
export default function CliTokensPage() {
  const { ready, loggedIn, isAdmin, doLogout } = useAuth();
  const navigate = useNavigate();
  const { message, modal } = AntdApp.useApp();

  useEffect(() => {
    if (ready && !loggedIn) {
      window.location.hash = "#/login";
    }
  }, [ready, loggedIn]);

  // 与列表页一致：非 admin 用户不让进 Studio
  useEffect(() => {
    if (ready && loggedIn && !isAdmin) {
      modal.warning({
        title: "无权访问",
        content: "Studio 仅管理员可访问，你当前的账号无权限。",
        okText: "退出登录",
        onOk: () => {
          void doLogout();
        },
      });
    }
  }, [ready, loggedIn, isAdmin, doLogout, modal]);

  const [tokens, setTokens] = useState<CliToken[]>([]);
  const [loading, setLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedCliToken | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setTokens(await listCliTokens());
    } catch (e) {
      message.error(e instanceof Error ? e.message : "加载令牌失败");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    if (ready && loggedIn && isAdmin) void load();
  }, [ready, loggedIn, isAdmin, load]);

  const revoke = async (id: string) => {
    setRevokingId(id);
    try {
      await revokeCliToken(id);
      message.success("令牌已吊销");
      setTokens((prev) => prev.filter((t) => t.id !== id));
    } catch (e) {
      message.error(e instanceof Error ? e.message : "吊销失败");
    } finally {
      setRevokingId(null);
    }
  };

  const openCreate = () => {
    setName("");
    setCreated(null);
    setCreateOpen(true);
  };

  const closeCreate = () => {
    setCreateOpen(false);
    setCreated(null);
    setName("");
  };

  const submitCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      message.warning("请输入设备名");
      return;
    }
    if (trimmed.length > 64) {
      message.warning("设备名不能超过 64 个字符");
      return;
    }
    setCreating(true);
    try {
      const res = await createCliToken(trimmed);
      setCreated(res);
      void load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        message.error("已存在同名的有效令牌，请换一个设备名");
      } else {
        message.error(e instanceof Error ? e.message : "创建失败");
      }
    } finally {
      setCreating(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success("已复制");
    } catch {
      message.error("复制失败，请手动选择复制");
    }
  };

  const columns: ColumnsType<CliToken> = [
    { title: "设备名", dataIndex: "name", key: "name" },
    {
      title: "令牌",
      dataIndex: "tokenHint",
      key: "tokenHint",
      render: (v: string) => <code className="text-xs">{v}</code>,
    },
    {
      title: "最后使用时间",
      dataIndex: "lastUsedAt",
      key: "lastUsedAt",
      render: (v: string | null) => formatTime(v),
    },
    {
      title: "最后使用 IP",
      dataIndex: "lastUsedIp",
      key: "lastUsedIp",
      render: (v: string | null) =>
        v ? v : <span className="text-slate-400">—</span>,
    },
    {
      title: "创建时间",
      dataIndex: "createdAt",
      key: "createdAt",
      render: (v: string) => formatTime(v),
    },
    {
      title: "操作",
      key: "actions",
      width: 100,
      render: (_: unknown, r: CliToken) => (
        <Popconfirm
          title="确认吊销该令牌？"
          description="吊销后使用该令牌的 CLI 将无法再访问。"
          okText="吊销"
          okButtonProps={{ danger: true }}
          cancelText="取消"
          onConfirm={() => revoke(r.id)}
        >
          <Button
            danger
            size="small"
            icon={<FiTrash2 />}
            loading={revokingId === r.id}
          >
            吊销
          </Button>
        </Popconfirm>
      ),
    },
  ];

  if (!loggedIn) return null;
  if (ready && loggedIn && !isAdmin) return null;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-600 dark:bg-boxdark dark:text-slate-300">
      {/* 标题卡 */}
      <div className="m-4 mb-2 rounded-2xl border border-slate-200/80 bg-white px-5 py-3.5 dark:border-strokedark dark:bg-boxdark">
        <div className="flex items-center justify-between gap-4 overflow-auto">
          <h2 className="min-w-24 text-xl font-bold text-slate-900 dark:text-white">
            CLI 令牌
          </h2>
          <div className="flex items-center gap-2">
            <Button icon={<FiArrowLeft />} onClick={() => navigate("/")}>
              返回草稿
            </Button>
            <Button type="primary" icon={<FiPlus />} onClick={openCreate}>
              新建令牌
            </Button>
          </div>
        </div>
      </div>

      {/* 列表区 */}
      <section className="mx-4 mb-4 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-strokedark dark:bg-boxdark">
        <Table<CliToken>
          rowKey="id"
          columns={columns}
          dataSource={tokens}
          loading={loading}
          pagination={false}
          locale={{ emptyText: "暂无令牌" }}
        />
      </section>

      <Modal
        title={created ? "令牌已创建" : "新建 CLI 令牌"}
        open={createOpen}
        onCancel={closeCreate}
        maskClosable={false}
        destroyOnHidden
        footer={
          created ? (
            <Button type="primary" onClick={closeCreate}>
              我已保存，关闭
            </Button>
          ) : (
            <>
              <Button onClick={closeCreate}>取消</Button>
              <Button type="primary" loading={creating} onClick={submitCreate}>
                创建
              </Button>
            </>
          )
        }
      >
        {created ? (
          <div className="flex flex-col gap-3">
            <Alert
              type="warning"
              showIcon
              title="令牌只显示这一次，关闭后无法再次查看，请立即复制保存。"
            />
            <div>
              <div className="mb-1 text-sm text-slate-500">令牌</div>
              <div className="flex items-center gap-2">
                <Input readOnly value={created.token} className="font-mono" />
                <Button icon={<FiCopy />} onClick={() => copy(created.token)}>
                  复制
                </Button>
              </div>
            </div>
            <div>
              <div className="mb-1 text-sm text-slate-500">
                在终端执行以下命令，按提示粘贴令牌完成登录：
              </div>
              <div className="flex items-center gap-2">
                <Input readOnly value="fluxblog login" className="font-mono" />
                <Button
                  icon={<FiCopy />}
                  onClick={() => copy("fluxblog login")}
                >
                  复制
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div>
            <div className="mb-1 text-sm text-slate-500">设备名</div>
            <Input
              autoFocus
              placeholder="例如：MacBook Pro"
              maxLength={64}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onPressEnter={submitCreate}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
