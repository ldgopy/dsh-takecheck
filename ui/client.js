window.__ModuleLoader__.load({
  id: "dsh-takecheck",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    return {
      inject: ["slots"],
      apply(ctx) {
        const open = () => window.dispatchEvent(new Event("takecheck:open"));
        function Overlay() {
          const dialog = React.useRef(null);
          const [loaded, setLoaded] = React.useState(false);
          React.useEffect(() => {
            const show = () => {
              setLoaded(true);
              dialog.current?.showModal();
            };
            const close = (e) => {
              if (
                e.source === dialog.current?.querySelector("iframe")?.contentWindow &&
                e.origin === location.origin &&
                e.data === "takecheck:close"
              )
                dialog.current.close();
            };
            window.addEventListener("takecheck:open", show);
            window.addEventListener("message", close);
            return () => {
              window.removeEventListener("takecheck:open", show);
              window.removeEventListener("message", close);
            };
          }, []);
          const pause = () =>
            dialog.current
              ?.querySelector("iframe")
              ?.contentWindow?.postMessage("takecheck:pause", location.origin);
          return h(
            "dialog",
            {
              ref: dialog,
              onClose: pause,
              "aria-label": "AI 审片师",
              style: {
                background: "#101318",
                margin: "auto",
                padding: 0,
                width: "96vw",
                height: "94vh",
                maxWidth: 1680,
                maxHeight: "94vh",
                border: "1px solid #393e46",
                borderRadius: 16,
                boxShadow: "0 14px 70px #0009",
                overflow: "hidden",
              },
            },
            loaded
              ? h("iframe", {
                  src: "/takecheck/",
                  title: "TakeCheck",
                  style: { width: "100%", height: "100%", border: 0, display: "block" },
                })
              : null,
          );
        }
        function Button() {
          return h(
            "button",
            {
              type: "button",
              title: "打开 AI 审片师",
              onClick: open,
              "aria-label": "打开 AI 审片师",
              style: {
                display: "grid",
                placeItems: "center",
                height: 26,
                width: 26,
                border: 0,
                background: "none",
                color: "inherit",
                cursor: "pointer",
              },
            },
            h(
              "svg",
              {
                width: 18,
                height: 18,
                viewBox: "0 0 24 24",
                fill: "none",
                stroke: "currentColor",
                strokeWidth: 1.7,
                strokeLinecap: "round",
                strokeLinejoin: "round",
              },
              h("path", {
                d: "M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3m13 5h3a2 2 0 0 0 2-2v-3M7.5 12l3 3 6-6",
              }),
            ),
          );
        }
        const mount = (name, component) =>
          ctx.slots.inject(name, () => ctx.slots.register({ name, id: "takecheck" }, component));
        mount("shell.overlay", Overlay);
        mount("sidebar.workspaces.header.action", Button);
        mount("sidebar.panellist.actions", ({ onDismiss }) =>
          h(
            "button",
            {
              type: "button",
              "aria-label": "打开 AI 审片师",
              style: {
                display: "block",
                cursor: "pointer",
                padding: "8px 12px",
                textAlign: "left",
                width: "100%",
              },
              onClick: () => {
                onDismiss?.();
                open();
              },
            },
            "AI 审片师",
          ),
        );
        mount("plugins.detail.actions", ({ subject }) =>
          subject.pkg?.name === "dsh-takecheck"
            ? h(
                "button",
                {
                  type: "button",
                  onClick: open,
                  style: {
                    cursor: "pointer",
                    padding: "5px 12px",
                    borderRadius: 8,
                    background: "#3cd7b3",
                    color: "#071815",
                  },
                },
                "打开 AI 审片师",
              )
            : null,
        );
      },
    };
  },
});
