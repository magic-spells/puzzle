---
name: App-building guide (worked against examples/blog)
status: built
connections:
  - DOC-SPEC
  - DOC-PUZZLE-FILE
  - DOC-TEMPLATE-SYNTAX
  - DOC-EVENTS
  - DOC-MODELS
  - DOC-DATASTORE
  - DOC-ROUTER
  - DOC-TESTING
  - DOC-APP-STRUCTURE
  - DECISION-D194-VITEST-PLUGIN
---

# Puzzle app-building guide

The path an app author takes, worked against the in-repo `examples/blog` reference app. It teaches the patterns and gotchas; the reference cards hold detail — [[DOC-TEMPLATE-SYNTAX]], [[DOC-EVENTS]], [[DOC-MODELS]], [[DOC-DATASTORE]], [[DOC-ROUTER]] — and [[DOC-SPEC]] holds the contract.

## Quick start

The CLI is a prebuilt Go binary shipped through npm. Puzzle needs Node 24 or later.

```bash
npm install -g @magic-spells/puzzle
puzzle init my-app
cd my-app && npm install
npm run dev
```

`puzzle init` takes `--template default|static` and `--typescript`. `npm test` runs the starter tests in `tests/` (Vitest) and `npm run build` makes the production build. Commands in the docs a new user pastes carry no `#` comments: zsh, the macOS default, passes them on as arguments.

`puzzle init` is the only onboarding path; there is no `npx create-*` wrapper ([[DECISION-D77-INIT-PROMPTS]]). The app depends on `@magic-spells/puzzle` locally, so collaborators only need `npm install`; `npm install -D @magic-spells/puzzle` adds runtime + CLI to an existing project.

Inside a project, run Puzzle through its npm scripts or `npx puzzle <command>`: the project's own CLI always matches its installed Puzzle. A global `puzzle` 0.10 or later stops when it is across a breaking release from the project ([[DECISION-D202-CLI-RUNTIME-VERSION-PAIR]]); an older one builds against the wrong runtime without a word.

`--typescript` scaffolds `<script lang="ts">` components, `app/app.ts`, a strict `tsconfig.json` and a `check` script. The build strips types without checking them; `puzzle check` is the type check. With a `tsconfig.json`, `puzzle generate` writes TypeScript stubs.

Every template also ships a working test suite ([[DECISION-D194-VITEST-PLUGIN]]): `tests/` holds a component test (`default`: `Counter.test.js`) or a home-page test (`static`: `Home.test.js`), `vitest.config.js` registers the `puzzle()` plugin from `@magic-spells/puzzle/vitest` so tests can import `.pzl` files, and `npm test` runs them. Testing, below, covers writing more.

## Project structure

```
my-app/
├── app/
│   ├── app.js | app.ts   # PuzzleApp config + mount
│   ├── routes.js         # route table
│   ├── models/           # PuzzleModel classes + index.js registry
│   ├── views/            # routed .pzl views
│   ├── components/       # reusable .pzl components
│   ├── layouts/          # route layouts with <Outlet/>
│   ├── assets/           # source assets, incl. {#svg} files
│   ├── locales/          # <tag>.json translations (optional)
│   ├── styles/           # Tailwind entry + global CSS
│   └── public/           # index.html + static files (copied to dist/)
├── tests/                # Vitest tests (*.test.js | *.test.ts)
├── puzzle.json           # styles, i18n, dev proxy, output, build options
├── vitest.config.js      # puzzle() plugin + jsdom, for npm test
└── package.json
```

`@/` resolves to `app/` in every module import, from any depth (`import PostCard from '@/components/PostCard.pzl'`); `puzzle init` writes the matching `paths` entry for editors. `{#svg '…'}` paths resolve against `app/assets/`. Styling is per-file `<style>` (optionally `scoped`) or Tailwind: `puzzle add tailwind` wires `"styles": { "use": ["tailwindcss"] }`. Every `<style>` block lands in the one global stylesheet, minified in production. CSS only one page needs goes in a file its view (or layout, or a component it uses) imports from `<script>`: `import './agency.css';`. With `"output": "static"` each page links its own sheet holding just the CSS its views import, in `puzzle build` and `puzzle dev` alike, so that CSS loads only on that page. A CSS file imported from `app.js` reaches no static page (the build warns); import it from a layout instead. [[DOC-APP-STRUCTURE]] has the layout rules.

## App entry

```javascript
// app/app.js
import { PuzzleApp } from '@magic-spells/puzzle';
import { adapter } from '@magic-spells/puzzle/adapter';
import routes from './routes.js';
import models from './models/index.js';

const app = new PuzzleApp({
  target: '#app',
  routes,
  models,
  adapter,          // opt-in server sync; tracked finds fetch on miss
  apiURL: '/api',   // adapter endpoints join onto this
  functions: {      // app functions, called by name in templates
    byline: (name) => (name ? `By ${name}` : 'By an unknown author')
  }
});

app.mount();
export default app;
```

All config keys: [[DOC-SPEC-ANATOMY]] §2. There is no seeding step.

## Routes

`app/routes.js` exports `{ path, name, view, layout?, meta? }` entries. A `:id` segment arrives as `params.id` in `data({ params, props })`; `'*'` matches last and renders the 404 view. A layout renders the routed view at `<Outlet/>`. Nesting, guards, lazy views, query, head, scroll and focus: [[DOC-ROUTER]].

## Models

```javascript
// app/models/post.js
import { PuzzleModel, Puzzle } from '@magic-spells/puzzle';

export default class Post extends PuzzleModel {
  static schema = {
    id:          Puzzle.string().primary(),
    title:       Puzzle.string().required(),
    body:        Puzzle.string().required(),
    authorId:    Puzzle.string(),
    tags:        Puzzle.array().default(() => []),
    publishedAt: Puzzle.date(),
    author:      Puzzle.belongsTo('user'),    // FK 'authorId' inferred
    comments:    Puzzle.hasMany('comment')    // FK 'postId' inferred
  };

  // Computed properties are plain getters. Server dates arrive as ISO strings.
  get publishedDate() { return new Date(this.publishedAt); }

  static adapter = {
    endpoint: '/posts.json',   // findMany('post') GETs /api/posts.json
    // Any one verb can be a fetch function. This static demo "server" has no
    // per-record URLs, so loadOne reads the collection file.
    async loadOne(fetch, id) {
      const res = await fetch('/api/posts.json');
      if (!res.ok) return res;
      const posts = await res.json();
      return posts.find((p) => String(p.id) === String(id)) ?? new Response(null, { status: 404 });
    }
  };
}
```

`models/index.js` exports `{ user: User, post: Post, comment: Comment }`. A model with no `adapter` keeps every find a local read.

- A non-OK `Response` becomes a `PuzzleAdapterError`; a 404 on the auto-fetch path commits `null`.
- Without `adapter` in the app config, none of the sync runtime ships. `record.destroy()` is always local-only; `save()`/`delete()` sync.
- Validation is core: `createRecord` and `update` throw `PuzzleValidationError`; `Model.validate(data, { fields })` returns `{ valid, errors }` for form UX.

## Views

```html
<!-- a post page with a hand-written comment form; examples/blog's PostDetail.pzl uses createForm (Forms, below) -->
<puzzle-view class="detail">
  {#if post}
    <h1>{ post.title }</h1>
    <p>
      {#if author}{ byline(author.name) } · {/if}
      { date(post.publishedAt, 'long') } · { post.readingTime } min read
    </p>
    <p>{ post.body }</p>

    <h2>{ pluralize(comments.length, 'comment') }</h2>
    {#for comment in comments}
      <CommentItem comment={ comment } @remove={ removeComment(comment) }></CommentItem>
    {/for}

    <form @submit={ addComment(event) }>
      <input type="text" placeholder="Your name" value={ authorName } />
      <textarea value={ commentText }></textarea>
      <button type="submit" disabled={ !canComment }>Add comment</button>
    </form>
  {:else}
    <h1>Post not found</h1>
  {/if}
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';
import CommentItem from '@/components/CommentItem.pzl';

export default class PostDetailView extends PuzzleView {
  created() {
    this.setState({ commentText: '', authorName: '' });   // local form state
  }

  data({ params }) {
    const store = this.ctx.store;
    const local = this.getData();
    const post = store.findOne('post', params.id);
    // Relationships never fetch; ask for the related record with one more
    // tracked find on the foreign key.
    const author = post ? store.findOne('user', post.authorId) : null;
    const comments = post ? [...post.comments].sort((a, b) => a.createdAt - b.createdAt) : [];
    return {
      post, author, comments,
      commentText: local.commentText,
      authorName: local.authorName,
      canComment: (local.commentText ?? '').trim() !== ''
    };
  }

  events = {
    addComment: (event) => {
      event.preventDefault();
      const { commentText, authorName } = this.getData();
      if (!commentText.trim()) return;
      this.ctx.store.createRecord('comment', {
        postId: this.params.id, author: authorName.trim() || 'Anonymous', text: commentText.trim()
      });
      this.setState({ commentText: '', authorName: '' });
    },
    removeComment: (comment) => comment.destroy()   // the parent owns the mutation
  };
}
</script>
```

What this shows:

- **`data({ params, props, shared })`** takes one object: route params, props, and `shared`, the values ancestor views hand down with `share()` (always an object, so `shared: { filter = {} }` is safe). It may be `async`, runs on mount, on param/prop change and when a store read it made changes, and subscribes to every store query it runs.
- **Auto-fetch:** with the adapter installed, a tracked `findOne`/`findMany` miss runs the model's read verb, and the view commits only once every read settles (here the post in round 1, the author in round 2). A committed `null` means "does not exist", never "still loading", so `{:else}` needs no loading flag.
- **Templates never reach the instance:** `this` is a compile error in a template, so logic lives in `data()` and the template reads named fields like `canComment`. Functions are calls (`byline(…)`, `date(…)`); the count is `.length`.
- **Components** are tags whose first character is not `a`–`z`, resolved against the script's imports.

## Form binding

`value={ … }` and `checked={ … }` on a plain `<input>`, `<textarea>` or `<select>` bind both ways when the expression is a bare key or a plain member path of any depth, such as `profile.hue` or `form.values.title` ([[DECISION-D147-IMPLICIT-TWO-WAY-BINDING]]). **Bind the path you want written:**

- **Local draft, bare key** (`value={ authorName }`): the write is `setState` + `refresh`, so everything `data()` derives from the key recomputes within the same keystroke. Seed the key in `created()` and read it back in `data()` with `this.getData()`.
- **Record field, member path** (`checked={ profile.subscribed }`): each edit goes through `record.update()`, so validation runs and subscribed views re-render. Bind the record path rather than copying the field into a local key `data()` also derives from the record — that key is overwritten on the next commit (dev warns once per key).
- **Constrained field, draft + submit:** a bound record path validates every keystroke, so a `required()` field could never be emptied. Bind a draft instead and validate on submit; the forms module below does this for you. A rejected bind reaches `onError` with `phase: 'bind'`.
- **Opting out:** an author `@input`/`@change` suppresses the synthesized write; a non-path expression (`value={ name ?? '' }`) or a static `readonly` does not bind. Use the non-path form when Escape must revert.

`@magic-spells/puzzle/testing`'s `type()` drives a bound control the way a real edit does ([[DOC-TESTING]]).

### Forms

For a form with rules, `@magic-spells/puzzle/forms` holds the draft and its bookkeeping ([[FEATURE-FORMS]]). It is opt-in; an app that never imports it ships none of it.

```html
<form @submit={ save(event) } @focusout={ touch(event) } novalidate>
  <input name="text" value={ form.values.text } />
  {#if form.errors.text}<p class="error">{ form.errors.text }</p>{/if}
  <button disabled={ form.submitting }>Post</button>
</form>
```

```js
import { createForm } from '@magic-spells/puzzle/forms';

created() {
  this.form = createForm(this, Comment, { from: { author: '', text: '' }, fields: ['author', 'text'] });
}
events = {
  touch: (event) => this.form.touch(event),
  save: async (event) => {
    const saved = await this.form.submit(event, (values) => this.ctx.store.createRecord('comment', values));
    if (saved) this.form.reset({ author: '', text: '' });
  },
};
```

- **Errors come from the model** (`Model.validate`), and show once the user leaves a field (the `@focusout` handler, which needs a `name` on each control) or tries to submit. After that they clear the moment the value is fixed.
- **`submit()`** focuses the first invalid control, ignores a second submit while one is running, and maps a server's field errors (a thrown `PuzzleValidationError`, or a 4xx body with `errors`) onto `form.errors`. Anything else lands in `form.error` and reaches `onError` with `phase: 'submit'`.
- **`form.dirty`**, **`form.changed.title`** and **`form.valid`** are ready for a Save button or a leave-page prompt; `form.reset()` goes back to the saved values.
- **The Field piece** takes `form={ form } name="text"` and wires the value, the error and the blur itself. It writes the input's text as a string, so bind a number field with a plain `<input type="number" name="price" value={ form.values.price } />` instead.
- **Bind a field itself, never a step inside it.** A bind on `form.values.address.city` writes onto the source's own object, so `dirty` stays false and `reset()` cannot undo it. Change an object field whole in a handler: `this.form.set('address', { ...this.form.values.address, city })`.
- Import it as `createForm`. A template reading `form` means the state key, and an imported `form` would shadow it.

## Components

A component's `<puzzle-view>` carries no attributes and wraps one root element. Default content projects through `<Children/>`; named regions are `<Slot name="header"/>`, filled by a direct child with a static `slot="header"`.

```html
<!-- app/components/Button.pzl -->
<puzzle-view>
  <button class="btn btn--{ variant }" type={ type } disabled={ disabled } @click={ handleClick }>
    <Children/>
  </button>
</puzzle-view>

<script>
import { PuzzleView } from '@magic-spells/puzzle';

export default class Button extends PuzzleView {
  data({ props }) {
    return { variant: props.variant || 'primary', type: props.type || 'button', disabled: props.disabled || false };
  }
  events = {
    handleClick: (event) => {
      if (this.getData().disabled) return;
      const { press } = this.props;
      if (typeof press === 'function') press(event);
    }
  };
}
</script>
```

The parent writes `<Button variant="primary" @press={ goToPosts }>Browse</Button>`. `@press` on a component is a **callback prop**: the child calls `this.props.press`. There is no `$emit`; the child reports intent and the parent owns mutations. Related components ship as a family (`<Frame.Wrapper>`); `puzzle generate component Frame --family Wrapper,Content` scaffolds one.

## Key patterns

- **Never call `store.loadMany`/`loadOne` inside `data()`** — tracked finds already fetch, and dev warns. The explicit loads are for event handlers; `store.loadOne` there is the force-refresh idiom.
- **Relationships never fetch** (`post.author`), so a 50-row list never fires 50 GETs; write the tracked find on the foreign key when a view needs the record.
- **`setState()` is enough** ([[DECISION-D23-REFRESH-PATTERN]]). When `data()` read the key through `this.getData()` or `this.getState()`, the next render re-runs `data()` first, once however many writes came before it; a key `data()` never read just re-renders. In an async `data()`, call `getData()`/`getState()` before the first `await`; a call after it is not tracked. Call `this.refresh()` only to re-run `data()` on purpose, when it derives from an instance field or other state the runtime cannot see, or when you need the new model rendered before your next line runs.
- **`getState()` reads only what `setState()` wrote** ([[DECISION-D191-SET-STATE-GET-STATE]]); `getData()` reads the merged model, with `data()`'s values over local state.
- **Stable object props:** props compare with `===`, so a fresh object from every `data()` run re-runs the child. Wrap derived objects in `this.memo(key, deps, factory)` ([[DOC-SPEC-VIEW]] §32). Primitive props need no memo, and data-independent callback props are cached by the compiler.
- **Animations:** an `animations = { in, out }` class field animates the instance root via WAAPI; `to` must equal the resting style and height cannot animate to `auto` ([[DOC-SPEC-VIEW]] §12, §39).

## Testing

`npm test` runs Vitest over `tests/`. A test imports the `.pzl` file it covers, mounts it with `@magic-spells/puzzle/testing`, and drives it through its handle; every handle action waits for the re-render, so assertions read the page right after it.

```javascript
import { expect, test } from 'vitest';
import { mountView } from '@magic-spells/puzzle/testing';
import Counter from '../app/components/Counter.pzl';

test('the counter goes up', async () => {
  const view = await mountView(Counter, { props: { label: 'Clicks' } });
  await view.click('[aria-label="Increase"]');
  expect(view.find('.count').textContent).toBe('1');
  view.destroy();
});
```

Pass `models` to `mountView` for a view that reads the store, or boot the whole app with `createTestApp({ routes, models })` to test models and navigation. The `puzzle()` plugin in `vitest.config.js` compiles each `.pzl` import with the installed CLI and resolves `@/` like the build. [[DOC-TESTING]] lists the full helper surface.

## Backends in dev

In `puzzle.json`:

```json
{
	"dev": {
		"proxy": {
			"/api": "http://localhost:3091",
			"/cms": { "target": "https://cms.example.com", "changeOrigin": true }
		}
	}
}
```

`puzzle dev` forwards `/api` and `/api/*` with the path unchanged, so the app can use `apiURL: ''` and stay same-origin. The backend gets the browser's `Host` header (`localhost:<dev port>`), which is what a local backend expects. A hosted backend behind a platform router, CDN or virtual host picks the site by `Host` and answers that with an error page (404, 403 or 421) or the wrong site; give it the object form with `changeOrigin: true` and it gets its own host instead, for requests and WebSocket upgrades alike. As in Vite, `changeOrigin` never touches `Origin`, so a backend that compares `Origin` with `Host` (Django's CSRF check, Rails' origin check, Go WebSocket servers) then rejects POSTs and WebSocket connects unless it is set to accept the dev origin: Django through `CSRF_TRUSTED_ORIGINS`, the Go WebSocket libraries through their origin options. Rails has no allowlist, so there only turning its origin check off helps. In Vite the string form also sets `changeOrigin`; here it does not, so a Vite string entry for a hosted API needs the object form. Only `target` and `changeOrigin` are read: Vite's `rewrite` and other options are ignored, and a path in the target URL is dropped. A prefix must start with `/` and cannot be the root. Restart after changing it; production builds ignore it.

## Commands

In a project, run these as `npx puzzle <command>` (or the npm scripts) so the CLI matches the installed Puzzle. `puzzle dev`, `puzzle build` (`--static`, `--hybrid`), `puzzle preview`, `puzzle check` (`--fix` rewrites code written for an older Puzzle), `puzzle generate`, `puzzle add tailwind|theme|piece|deploy|skills`, `puzzle doctor`, `puzzle info`, `puzzle upgrade`. Flags: [[DOC-RELEASE-SURFACE]] and [[DOC-SPEC-BUILD]] §13.
