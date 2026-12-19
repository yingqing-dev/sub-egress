import { ref, computed } from 'vue';

export default {
  name: 'NodePool',
  props: {
    nodes: { type: Array, required: true },
    dynamicGroups: { type: Array, default: () => [] }
  },
  setup(props) {
    const isMasterCollapsed = ref(localStorage.getItem('sub_egress_nodepool_master_collapsed') === 'true');
    const isPhysicalCollapsed = ref(localStorage.getItem('sub_egress_nodepool_physical_collapsed') !== 'false');
    const searchQuery = ref('');
    const selectedCountry = ref('ALL');
    const selectedGroup = ref(null);
    const sortByLatency = ref(false);

    // 延迟测速状态管理（前端即时缓存 + 后端数据库双向联动）
    const initialLatencies = (() => {
      try {
        return JSON.parse(localStorage.getItem('sub_egress_node_latencies') || '{}');
      } catch (e) {
        return {};
      }
    })();
    const nodeLatencies = ref(initialLatencies);
    const testingNodeIds = ref(new Set());
    const isBatchTesting = ref(false);

    const saveLatencies = () => {
      try {
        localStorage.setItem('sub_egress_node_latencies', JSON.stringify(nodeLatencies.value));
      } catch (e) {}
    };

    const isTestingNode = (id) => testingNodeIds.value.has(id);

    // 优先读取前端即时测速结果，未手动测速时直接读取后端定时巡检任务入库的延迟数据
    const getNodeLatency = (id) => {
      const mem = nodeLatencies.value[id] || nodeLatencies.value[String(id)];
      if (mem && mem.latency !== undefined) return mem.latency;
      const n = props.nodes.find(item => item.id === id);
      return n && n.latency !== undefined ? n.latency : null;
    };

    const getNodeStatus = (id) => {
      const mem = nodeLatencies.value[id] || nodeLatencies.value[String(id)];
      if (mem && mem.status) return mem.status;
      const n = props.nodes.find(item => item.id === id);
      return n ? n.latency_status : null;
    };

    const formatNodeLatency = (id) => {
      if (isTestingNode(id)) return '测速中...';
      const lat = getNodeLatency(id);
      if (lat !== null && lat !== undefined) {
        return `${lat} ms`;
      }
      const st = getNodeStatus(id);
      if (st === 'tls_error') return '证书异常';
      if (st === 'timeout') return '超时';
      if (st === 'refused') return '拒绝';
      if (st && st !== 'ok') return '不可达';
      return '测延迟';
    };

    const getLatencyBadgeClass = (id) => {
      if (isTestingNode(id)) {
        return 'bg-sky-50 text-sky-600 border-sky-300 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800 animate-pulse';
      }
      const lat = getNodeLatency(id);
      const st = getNodeStatus(id);
      if (lat !== null && lat !== undefined) {
        if (lat < 250) {
          return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800 hover:bg-emerald-100';
        }
        if (lat < 500) {
          return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800 hover:bg-sky-100';
        }
        return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800 hover:bg-amber-100';
      }
      if (st && st !== 'ok') {
        return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950 dark:text-rose-300 dark:border-rose-800 hover:bg-rose-100';
      }
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700 hover:bg-sky-50 hover:text-sky-600 hover:border-sky-300 dark:hover:bg-sky-950 dark:hover:text-sky-300';
    };

    // 前端手动点测单个节点（触发后端即时握手测速并就地更新 DB 与界面）
    const pingSingleNode = async (node) => {
      if (testingNodeIds.value.has(node.id)) return;
      testingNodeIds.value.add(node.id);
      try {
        const resp = await fetch(`/api/nodes/${node.id}/ping`, { 
          method: 'POST',
          credentials: 'include'
        });
        if (resp.ok) {
          const data = await resp.json();
          nodeLatencies.value = {
            ...nodeLatencies.value,
            [String(node.id)]: {
              latency: data.latency,
              status: data.status,
              time: Date.now()
            }
          };
          saveLatencies();
        }
      } catch (err) {
        nodeLatencies.value = {
          ...nodeLatencies.value,
          [String(node.id)]: {
            latency: null,
            status: 'error',
            time: Date.now()
          }
        };
      } finally {
        testingNodeIds.value.delete(node.id);
      }
    };

    // 批量并发测速（支持测试当前展示/筛选的节点）
    const pingCurrentFilteredNodes = async () => {
      if (isBatchTesting.value) return;
      const targetList = filteredNodes.value;
      if (!targetList.length) return;

      isBatchTesting.value = true;
      const ids = targetList.map(n => n.id);
      ids.forEach(id => testingNodeIds.value.add(id));

      try {
        const resp = await fetch('/api/nodes/ping', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ node_ids: ids })
        });
        if (resp.ok) {
          const data = await resp.json();
          nodeLatencies.value = {
            ...nodeLatencies.value,
            ...data.results
          };
          saveLatencies();
        }
      } catch (err) {
        console.error('Batch ping error:', err);
      } finally {
        ids.forEach(id => testingNodeIds.value.delete(id));
        isBatchTesting.value = false;
      }
    };

    // 获取动态组的最佳延迟
    const getGroupBestLatency = (grp) => {
      if (!grp.proxies || !grp.proxies.length) return null;
      let minLat = null;
      for (const proxyName of grp.proxies) {
        const matched = props.nodes.find(n => n.display_name === proxyName);
        if (matched) {
          const lat = getNodeLatency(matched.id);
          if (lat !== null && lat !== undefined) {
            if (minLat === null || lat < minLat) {
              minLat = lat;
            }
          }
        }
      }
      return minLat;
    };

    const toggleMasterCollapse = () => {
      isMasterCollapsed.value = !isMasterCollapsed.value;
      localStorage.setItem('sub_egress_nodepool_master_collapsed', isMasterCollapsed.value ? 'true' : 'false');
    };

    const togglePhysicalCollapse = () => {
      isPhysicalCollapsed.value = !isPhysicalCollapsed.value;
      localStorage.setItem('sub_egress_nodepool_physical_collapsed', isPhysicalCollapsed.value ? 'true' : 'false');
    };

    const countryStats = computed(() => {
      const stats = {};
      for (const n of props.nodes) {
        const cc = n.country_code || 'OTHER';
        stats[cc] = (stats[cc] || 0) + 1;
      }
      return stats;
    });

    const getCountryFlag = (cc) => {
      const n = props.nodes.find(item => item.country_code === cc);
      return n ? n.country_flag : '🌐';
    };

    const filterByGroup = (grp) => {
      if (selectedGroup.value && selectedGroup.value.name === grp.name) {
        selectedGroup.value = null;
      } else {
        selectedGroup.value = grp;
        selectedCountry.value = 'ALL';
        isPhysicalCollapsed.value = false; // 自动展开平铺节点以便用户核对成员
      }
    };

    const filteredNodes = computed(() => {
      let list = props.nodes.filter(n => {
        // 如果激活了动态组筛选
        if (selectedGroup.value && selectedGroup.value.proxies) {
          if (!selectedGroup.value.proxies.includes(n.display_name)) {
            return false;
          }
        }
        // 国家筛选
        if (selectedCountry.value !== 'ALL' && n.country_code !== selectedCountry.value) {
          return false;
        }
        // 关键字搜索
        if (searchQuery.value) {
          const q = searchQuery.value.toLowerCase();
          return (
            (n.display_name && n.display_name.toLowerCase().includes(q)) ||
            (n.server && n.server.toLowerCase().includes(q)) ||
            (n.node_type && n.node_type.toLowerCase().includes(q)) ||
            (n.source_name && n.source_name.toLowerCase().includes(q))
          );
        }
        return true;
      });

      if (sortByLatency.value) {
        list = [...list].sort((a, b) => {
          const latA = getNodeLatency(a.id);
          const latB = getNodeLatency(b.id);
          if (latA !== null && latB !== null) return latA - latB;
          if (latA !== null) return -1;
          if (latB !== null) return 1;
          return 0;
        });
      }

      return list;
    });

    return {
      isMasterCollapsed,
      toggleMasterCollapse,
      isPhysicalCollapsed,
      togglePhysicalCollapse,
      searchQuery,
      selectedCountry,
      selectedGroup,
      sortByLatency,
      filterByGroup,
      countryStats,
      getCountryFlag,
      filteredNodes,
      isTestingNode,
      getNodeLatency,
      getNodeStatus,
      formatNodeLatency,
      getLatencyBadgeClass,
      pingSingleNode,
      pingCurrentFilteredNodes,
      isBatchTesting,
      getGroupBestLatency
    };
  }
};
