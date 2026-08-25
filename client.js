/**
 * phone-push — 手机推送设置页（浏览器端）
 *
 * 注册到 `settings.section` 席位：设置弹层侧栏出现独立「手机推送」页。
 * 提供：
 *  - 总开关（停用一切推送）
 *  - 五个通知通道独立开关：后台任务 / 子代理 / 本轮失败 / 手机审批 / 回复完成
 *  - 审批等待窗循环按钮（30秒/90秒/3分/5分）
 *  - 失败推送「继续任务」按钮 + 继续等待窗循环按钮（5分/10分/30分/1小时）
 *  - 空闲判定开关 + 在场时间窗循环按钮（1/2/5 分钟三档）
 *  - 「发送测试消息」一键自检全链路
 * lazy-CJS 包协议（window.__ModuleLoader__.load），零依赖零构建。
 * 关键：对象级 exports.inject = ['slots']（vision-toolkit 验证过的模式），
 * 加载器等 slots 服务就绪后才调 apply，ctx.slots 随即可直接使用。
 */
window.__ModuleLoader__.load({
  id: 'phone-push',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports

    // React 是注册模块（dshmarket/vision-toolkit 同款获取方式），不存在全局 window.React。
    var React = require('react')

    function h(type, props) {
      var children = Array.prototype.slice.call(arguments, 2)
      return React.createElement.apply(React, [type, props].concat(children))
    }

    // 服务端状态 JSON → 组件模型；GET 初始化与 POST 响应共用同一形状。
    function toModel(json) {
      return {
        enabled: json.enabled !== false,
        channels: json.channels || {},
        idle: json.idle || {},
        wait: typeof json.approvalWaitSec === 'number' ? json.approvalWaitSec : 90,
        contWait: typeof json.continueWaitSec === 'number' ? json.continueWaitSec : 600,
      }
    }

    // 在场时间窗只有 1/2/5 分钟三档；审批等待窗有 30秒/90秒/3分/5分 四档。
    function idleBucket(seconds) {
      return seconds >= 300 ? 300 : (seconds >= 120 ? 120 : 60)
    }
    function idleLabel(seconds) {
      var b = idleBucket(seconds)
      return b === 300 ? '5 分钟' : (b === 120 ? '2 分钟' : '1 分钟')
    }
    function waitBucket(sec) {
      var n = Number(sec) || 90
      return n <= 30 ? 30 : (n <= 90 ? 90 : (n <= 180 ? 180 : 300))
    }
    function waitLabel(sec) {
      var b = waitBucket(sec)
      return b < 60 ? b + ' 秒' : Math.round(b / 60) + ' 分钟'
    }
    // 失败「继续」等待窗：5分/10分/30分/1小时 四档
    function contBucket(sec) {
      var n = Number(sec) || 600
      return n <= 300 ? 300 : (n <= 600 ? 600 : (n <= 1800 ? 1800 : 3600))
    }
    function contLabel(sec) {
      var b = contBucket(sec)
      return b >= 3600 ? (b / 3600) + ' 小时' : Math.round(b / 60) + ' 分钟'
    }

    function Switch(props) {
      var on = props.on
      var pillOuter = {
        position: 'relative',
        width: props.small ? '36px' : '44px',
        height: props.small ? '20px' : '24px',
        borderRadius: '999px',
        border: 'none',
        cursor: props.disabled ? 'default' : 'pointer',
        background: on ? '#4D6BFE' : 'var(--dsw-alias-bg-module-platform, rgba(128,128,128,0.25))',
        transition: 'background .16s',
        padding: '0',
        flexShrink: 0,
        opacity: props.disabled ? 0.45 : 1,
      }
      var knob = {
        position: 'absolute',
        top: '3px',
        left: on ? (props.small ? '19px' : '23px') : '3px',
        width: props.small ? '14px' : '18px',
        height: props.small ? '14px' : '18px',
        borderRadius: '50%',
        background: on ? '#FFFFFF' : 'var(--dsw-alias-label-tertiary, rgba(160,160,160,0.9))',
        transition: 'left .16s',
      }
      return h('button', {
        role: 'switch',
        'aria-checked': on === true,
        'aria-label': props.label || '',
        title: props.title || '',
        style: pillOuter,
        onClick: props.onChange,
      }, h('span', { style: knob }))
    }

    // 循环按钮的共用样式（在场时间窗 / 审批等待窗）。
    function cyclerStyle(enabled) {
      return {
        font: 'inherit', fontSize: '12px', cursor: enabled ? 'pointer' : 'default',
        color: 'var(--dsw-alias-label-secondary, inherit)',
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25))',
        borderRadius: '8px', background: 'transparent', padding: '3px 10px',
      }
    }

    function makeCard() {
      function Card() {
        var st = React.useState(null)
        var model = st[0]
        var setModel = st[1]
        var errState = React.useState('')
        var error = errState[0]
        var setError = errState[1]
        var okState = React.useState('')
        var okMsg = okState[0]
        var setOk = okState[1]

        React.useEffect(function () {
          var alive = true
          fetch('/phone-push/api')
            .then(function (r) { return r.json() })
            .then(function (json) {
              if (alive && json && json.ok) setModel(toModel(json))
            })
            .catch(function () {})
          return function () { alive = false }
        }, [])

        function patch(body) {
          setError('')
          setOk('')
          return fetch('/phone-push/api', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
            .then(function (r) { return r.json() })
            .then(function (json) {
              if (json && json.ok && json.channels) {
                setModel(toModel(json))
              } else {
                setError((json && json.message) || '操作失败')
              }
            })
            .catch(function () { setError('网络错误') })
        }

        // 一键自检：走宿主端完整 push 管线，结果直接显示在面板上。
        function sendTest() {
          setError('')
          setOk('')
          fetch('/phone-push/api', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ test: true }),
          })
            .then(function (r) { return r.json() })
            .then(function (j) {
              if (j && j.ok && j.test && j.test.ok) setOk('✓ 测试已推送到手机，收到即全链路畅通')
              else setError('测试失败：' + ((j && j.test && j.test.error) || '未知错误'))
            })
            .catch(function () { setError('网络错误') })
        }

        try {
        if (!model) {
          return h('div', { style: { padding: '14px 16px', color: 'var(--dsw-alias-label-tertiary, rgba(127,127,127,0.8))', fontSize: '13px' } },
            '手机推送提醒 · 加载中…')
        }

        var ch = model.channels || {}
        var idle = model.idle || {}
        var windowLabel = idleLabel(idle.seconds)

        var row = function (label, hint, node, dim) {
          return h('div', {
            key: label,
            style: {
              display: 'flex', alignItems: 'center', gap: '10px',
              padding: '7px 0', opacity: dim ? 0.55 : 1,
            },
          },
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('span', { style: { fontSize: '13px', color: 'var(--dsw-alias-label-primary, inherit)' } }, label),
              hint ? h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary, rgba(127,127,127,0.7))', marginLeft: '8px' } }, hint) : null,
            ),
            node,
          )
        }

        return h('div', { key: 'card' },
          h('div', {
            style: {
              border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.2))',
              borderRadius: '12px',
              background: 'var(--dsw-alias-bg-layer-3, transparent)',
              padding: '14px 16px',
            },
          },
            // 总开关行
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', { style: { fontSize: '15px', fontWeight: 600, color: 'var(--dsw-alias-label-primary, inherit)' } },
                  '手机推送提醒'),
                h('div', { style: { color: 'var(--dsw-alias-label-tertiary, rgba(127,127,127,0.8))', fontSize: '13px', lineHeight: 1.5, marginTop: '4px' } },
                  '后台任务与子代理结束、运行失败时推送到手机（ntfy）。按类别自由选择，热生效无需重启。'),
              ),
              Switch({ on: model.enabled, onChange: function () { patch({ enabled: !model.enabled }) }, label: '启用手机推送提醒' }),
            ),
            error ? h('div', { style: { color: 'var(--dsw-alias-label-error, #E54D4D)', fontSize: '12px', marginTop: '6px' } }, error) : null,
            okMsg ? h('div', { style: { color: 'var(--dsw-alias-label-success, #3AA76D)', fontSize: '12px', marginTop: '6px' } }, okMsg) : null,
            // 分隔线
            h('div', { style: { borderTop: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.15))', margin: '10px 0 2px' } }),
            // 通道行
            row('后台任务', '跑完/中断时', Switch({ small: true, on: ch.job !== false, disabled: !model.enabled, onChange: function () { patch({ channels: { job: ch.job === false } }) }, label: '后台任务通知' }), !model.enabled),
            row('子代理', '结束时', Switch({ small: true, on: ch.subagent !== false, disabled: !model.enabled, onChange: function () { patch({ channels: { subagent: ch.subagent === false } }) }, label: '子代理通知' }), !model.enabled),
            row('本轮运行失败', '总是高优先级', Switch({ small: true, on: ch.turnError !== false, disabled: !model.enabled, onChange: function () { patch({ channels: { turnError: ch.turnError === false } }) }, label: '失败通知' }), !model.enabled),
            row('手机审批', '卡片带允许/拒绝按钮，也可回复 y/n', Switch({ small: true, on: ch.approval !== false, disabled: !model.enabled, onChange: function () { patch({ channels: { approval: ch.approval === false } }) }, label: '手机审批' }), !model.enabled),
            row('审批等待', '超时回落电脑弹窗',
              h('button', {
                style: cyclerStyle(model.enabled),
                onClick: function () {
                  if (!model.enabled) return
                  var order = [30, 90, 180, 300]
                  var cur = waitBucket(model.wait)
                  patch({ approvalWaitSec: order[(order.indexOf(cur) + 1) % order.length] })
                },
              }, waitLabel(model.wait)),
              !model.enabled),
            row('继续等待', '失败推送上「继续任务」按钮的有效期',
              h('button', {
                style: cyclerStyle(model.enabled),
                onClick: function () {
                  if (!model.enabled) return
                  var order = [300, 600, 1800, 3600]
                  var cur = contBucket(model.contWait)
                  patch({ continueWaitSec: order[(order.indexOf(cur) + 1) % order.length] })
                },
              }, contLabel(model.contWait)),
              !model.enabled),
            row('回复完成', '整轮超过 3 分钟才推，附主要结论句', Switch({ small: true, on: ch.turnDone === true, disabled: !model.enabled, onChange: function () { patch({ channels: { turnDone: ch.turnDone !== true } }) }, label: '回复完成通知' }), !model.enabled),
            row('空闲才推送', '刚互动过就静音环境类', Switch({ small: true, on: idle.enabled !== false, disabled: !model.enabled, onChange: function () { patch({ idle: { enabled: idle.enabled === false } }) }, label: '空闲判定' }), !model.enabled),
            row('在场时间窗', null,
              h('button', {
                style: cyclerStyle(model.enabled && idle.enabled !== false),
                onClick: function () {
                  if (!model.enabled || idle.enabled === false) return
                  var cur = idleBucket(idle.seconds)
                  var next = cur === 60 ? 120 : (cur === 120 ? 300 : 60)
                  patch({ idle: { seconds: next } })
                },
              }, windowLabel),
              !model.enabled),
            // 自检入口
            h('div', { style: { display: 'flex', justifyContent: 'center', marginTop: '8px' } },
              h('button', {
                style: {
                  font: 'inherit', fontSize: '12px',
                  cursor: model.enabled ? 'pointer' : 'default',
                  color: 'var(--dsw-alias-label-secondary, inherit)',
                  border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,0.25))',
                  borderRadius: '8px', background: 'transparent', padding: '4px 14px',
                },
                disabled: !model.enabled,
                title: '向你的手机发一条测试消息，验证全链路',
                onClick: sendTest,
              }, '🧪 发送测试消息'),
            ),
          ),
        )
        } catch (renderError) {
          return h('div', { style: { padding: '14px 16px', color: '#E54D4D', fontSize: '13px' } },
            '手机推送面板渲染出错：' + String((renderError && renderError.message) || renderError))
        }
      }
      return Card
    }

    exports.name = 'phone-push'

    // 对象级服务声明（vision-toolkit 同款）：客户端加载器会等 slots 服务
    // 就绪后才调用 apply，届时 ctx.slots 可直接访问，无需函数式注入等待。
    exports.inject = ['slots']

    exports.apply = function apply(ctx) {
      // 专属设置页：settings.section 席位 → 设置侧栏出现「手机推送」入口。
      // 注册形状照抄 vision-toolkit lib/client.js:1238（普通函数 + inject 工厂）。
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register(
          { name: 'settings.section', id: 'phone-push', order: 45, label: '手机推送' },
          makeCard(),
        )
      })
    }

    return module.exports
  },
})
