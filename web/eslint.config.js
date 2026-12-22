import antfu from '@antfu/eslint-config'

export default antfu(
  {
    vue: true,
    typescript: {
      tsconfigPath: './tsconfig.app.json',
      // 只保留「未处理 Promise」这一族规则；其余类型感知规则在现有代码库上噪声过大。
      overridesTypeAware: {
        'ts/await-thenable': 'error',
        'ts/no-floating-promises': 'error',
        'ts/no-misused-promises': ['error', { checksConditionals: false, checksSpreads: false }],
        'ts/no-for-in-array': 'off',
        'ts/no-unnecessary-type-assertion': 'off',
        'ts/no-unsafe-argument': 'off',
        'ts/no-unsafe-assignment': 'off',
        'ts/no-unsafe-call': 'off',
        'ts/no-unsafe-member-access': 'off',
        'ts/no-unsafe-return': 'off',
        'ts/promise-function-async': 'off',
        'ts/restrict-plus-operands': 'off',
        'ts/restrict-template-expressions': 'off',
        'ts/return-await': 'off',
        'ts/strict-boolean-expressions': 'off',
        'ts/switch-exhaustiveness-check': 'off',
        'ts/unbound-method': 'off',
      },
    },
    unocss: true,
    formatters: true,
    rules: {
      'no-alert': 'off',
    },
  },
  {
    // 本仓库的单测统一用 node:test（`node --test tests/*.test.mjs`），不接 vitest；
    // 且常靠 new Function / vm 把 TS 源码跑起来做静态断言，这里没有代码注入面。
    files: ['tests/**'],
    rules: {
      'test/no-import-node-test': 'off',
      'no-new-func': 'off',
    },
  },
  {
    // 上游同步的「川蜀纪行 / 宠物旅行」组件目录。两类规则在这里必须关掉，理由都不是「懒得改」：
    //
    // 1. vue/custom-event-name-casing：上游的 emits 契约就是 kebab（withdraw-dog / claim-settle /
    //    buy-food / unlock-card…），父组件 PetTravelPanel.vue 按 kebab 监听。改成 camelCase 要同时
    //    改 emits、模板 @ 监听、父组件三处，且下次同步上游会整体回到 kebab —— 纯属反复制造冲突。
    //
    // 2. ts/no-use-before-define：报的是 computed 之间的前向引用（factsDogName → guardDog、
    //    heroSubtitle → remaining）。computed 的 getter 惰性求值，只在渲染时执行，那时两者都已
    //    初始化，运行时安全；调整定义顺序只会让下次同步上游时整段位移。
    //    注意：这条覆盖只针对本目录，其余文件的同类问题仍然是 error。
    files: ['src/components/activity/gameplays/chuanshu/**'],
    rules: {
      'vue/custom-event-name-casing': 'off',
      'ts/no-use-before-define': 'off',
    },
  },
  {
    // 两个上游同步文件：排版风格与本地规范不同（catch 与花括号同行、TS 类型用 `;` 分隔、
    // HTML 单行内容、CSS 单行规则）。这些全是纯排版，改它们只会让下次 `git merge-file`
    // 在这两个文件上产生上百行无意义冲突，而同步是本仓库的常态操作。
    //
    // 取舍：只关掉「纯排版」类规则，语义类规则（no-unused-vars、ts/no-use-before-define、
    // no-dupe-keys 等）继续生效 —— 那些才是真会藏 bug 的。
    files: ['src/stores/activity-center.ts', 'src/components/CloseFriendPanel.vue'],
    rules: {
      'style/indent': 'off',
      'style/brace-style': 'off',
      'style/member-delimiter-style': 'off',
      'style/max-statements-per-line': 'off',
      'style/no-multi-spaces': 'off',
      'style/no-multiple-empty-lines': 'off',
      'style/comma-dangle': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/max-attributes-per-line': 'off',
      'format/prettier': 'off',
    },
  },
  {
    // 川蜀纪行两个上游面板（MemoryTab / TripTab）：v3.52.0 同步上游时整份采纳其模板，
    // 上游用 2 空格缩进、本地规则要求 4 空格，逐行重排会在下次同步时产生数百行纯缩进冲突。
    // 与上一块同理：只关掉缩进类排版规则，语义类规则继续生效。
    files: [
      'src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue',
      'src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue',
      // eslint-plugin-vue 把 <style> / <template> 拆成虚拟子文件（`X.vue/0_style.css`），
      // 只写 .vue 本身匹配不到那些虚拟文件，CSS 里的 prettier 规则仍会报。
      'src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue/**',
      'src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue/**',
    ],
    rules: {
      'vue/html-indent': 'off',
      'vue/script-indent': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/max-attributes-per-line': 'off',
      'vue/multiline-html-element-content-newline': 'off',
      'style/indent': 'off',
      'format/prettier': 'off',
    },
  },
  {
    // 与 evolution 逐字锁定的两个概览组件（dashboard-evolution-port 测试逐字比对）。
    // 它们的 Uno 工具类顺序是上游写法，重排会破坏一比一校验，所以只关掉排序规则。
    files: ['src/components/DailyEarnings.vue', 'src/components/overview/FarmHeader.vue'],
    rules: {
      'unocss/order': 'off',
    },
  },
)
