# Projects Guide

[← Previous: Installation Guide](03-installation.md) | [Back to Documentation Home](README.md) | [Next: Skills Guide →](05-skills-guide.md)

---

## Table of Contents
- [What is a Project?](#what-is-a-project)
- [Creating a Project](#creating-a-project)
- [Project Structure](#project-structure)
- [Managing Files](#managing-files)
- [Advanced File Operations](#advanced-file-operations)
- [Using AI Chat](#using-ai-chat)
- [Project Settings](#project-settings)
- [Best Practices](#best-practices)
- [Example Workflow](#example-workflow)

---

## What is a Project?

A **project** is an organized workspace for a specific research topic or goal. Think of it as a dedicated folder that contains:

- All your research notes and documents
- AI chat conversations (automatically saved)
- Workflows specific to this research
- Project-specific settings

**Example projects**:
- "Q1 2026 Competitive Analysis"
- "New Feature Research - Dark Mode"
- "Customer Interview Synthesis"
- "Market Research - AI Tools Landscape"

**Why use projects**:
- **Organization**: Keep different research topics separate
- **Context**: AI understands what you're working on
- **History**: Full record of your research process
- **Sharing**: Easy to share entire projects with teammates
- **Portability**: All data in simple Markdown files

---

## Creating a Project

### Step 1: Open the New Project Dialog

1. Click the **"Projects"** tab in the left sidebar
2. Click the **"+ New Project"** button
3. The "Create New Project" dialog appears

### Step 2: Fill in Project Details

**Project Name** (required)
- Give your project a clear, descriptive name
- Example: "Q1 2026 Competitive Analysis"
- This becomes the folder name (lowercase, with hyphens)

**Project Goal** (required)
- Describe what you want to achieve
- Be specific - this helps AI understand your context
- Example: "Research top 5 competitors in the AI research tools space, analyze their features, pricing, and positioning, and create a comprehensive comparison report"

**Assign Skills** (optional)
- Select pre-existing skills to use in this project
- You can add or change skills later
- Example: Select "Research Assistant" and "Competitive Analyst"

### Step 3: Create the Project

1. Click **"Create Project"**
2. ProductOS creates the project folder and initial files
3. Your new project appears in the sidebar
4. The project opens automatically

### What Gets Created

When you create a project, ProductOS automatically sets up:

```text
your-project-name/
├── .metadata/
│   ├── project.json          # Project metadata
│   ├── memory.db             # Silent Learner local SQLite database (events & scores)
│   ├── memory-packs/         # Distilled memory packs and OKF sidecars
│   └── _context/             # OKF auto-generated product context files & navigation index
│       ├── index.md          # Navigation map of project artifacts & sidecars
│       └── .complete         # Generation completion marker
├── README.md                  # Initial project overview
└── (your files will go here)
```

---

## Project Structure

### Understanding Your Project Folder

Each project is a folder in your data directory containing:

**Visible Files & Artifact Folders** (your content):
- `README.md` - Project overview and notes
- `research-notes.md` - Your research findings (supporting nested folders in **Files**)
- `chat-2026-01-15.md` - AI chat transcripts (auto-created)
- Canonical artifact directories (`prds/`, `roadmaps/`, `competitive-research/`, `blogs/`, `pr-faqs/`, etc.) — managed in **Outputs (Artifacts)** with nested subfolder support

**Hidden Folders** (system files):
- `.metadata/` - Project configuration, metadata (`project.json`), Silent Learner memory (`memory.db`, `memory-packs/`), and OKF context steering (`_context/`)
- `.workflows/` - Workflow definitions (JSON files)

**Important**: You can edit any `.md` file with any text editor. They're just plain Markdown!

### File Naming Conventions

productOS automatically names files based on their purpose:

- **Chat transcripts**: `chat-YYYY-MM-DD.md` or `chat-YYYY-MM-DD-HH-MM.md`
- **Project files**: Whatever you name them (e.g., `competitive-analysis.md`)

**Best practices**:
- Use lowercase with hyphens: `feature-research.md`
- Be descriptive: `competitor-pricing-analysis.md` not `notes.md`
- Date important files: `2026-01-15-interview-summary.md`

---

## Managing Files

### Creating a New File

**Method 1: From the Sidebar**
1. Select your project in the sidebar
2. Click the **"+ New File"** button (or right-click the project)
3. Enter a file name (e.g., "competitive-analysis")
4. Click **"Create"**
5. The file opens in the editor

**Method 2: From the Menu**
1. With a project open, click the menu (☰)
2. Select **"New File"**
3. Follow the same steps

### Editing Files

productOS includes a built-in Markdown editor with:

- **Live preview** - See formatted output as you type
- **Syntax highlighting** - Easy to read Markdown syntax
- **Auto-save** - Changes saved automatically
- **Toolbar** - Quick formatting buttons

**Markdown basics**:
```markdown
# Heading 1
## Heading 2
### Heading 3

**Bold text**
*Italic text*

- Bullet point
- Another point

1. Numbered list
2. Second item

[Link text](https://example.com)

> Quote or callout
```

### Organizing Files

**Tips for organization**:
- Create a `README.md` as your project overview
- Use descriptive file names
- Group related content in separate files
- Use headings within files for structure
- Link between files using Markdown links

**Example structure**:
```
competitive-analysis/
├── README.md                    # Project overview
├── research-plan.md             # Initial planning
├── competitor-1-analysis.md     # Individual analyses
├── competitor-2-analysis.md
├── competitor-3-analysis.md
├── comparison-table.md          # Summary comparison
└── final-report.md              # Conclusions
```

### Deleting Files

1. Right-click the file in the sidebar
2. Select **"Delete"**
3. Confirm the deletion

**Note**: Deleted files are moved to your system's trash/recycle bin, not permanently deleted.

### Switching Projects (Project Selector)

You don't need to return to the Projects tab every time you want to switch context.
1. Look for the **Project Selector** in the top bar (center).
2. Click the dropdown to see all your active projects.
3. Select a project to switch instantly.
4. All your files, context, and chat history for that project will load automatically.

---

## Modern Research Editor

The built-in editor is more than just a place to type notes; it's a powerful tool meant for high-fidelity research and communication.

### 1. Rich & Raw Editing Modes

Toggle between two editing experiences:
- **Rich Mode (✎)**: A clean, WYSIWYG experience that feels like Notion or Google Docs. Best for writing and reading comfortably. 
- **Raw Mode (Code Icon)**: Full control over the underlying Markdown. Useful for complex formatting or debugging tags.

### 2. Quality Check & Artifact Guardrails

Never ship incomplete research.
1. Click the **"Quality Check"** button in the top toolbar.
2. productOS will automatically analyze your document type (PRD, Research Report, Pitch Deck).
3. It will identify **missing required sections** (e.g., if your PRD is missing Acceptance Criteria).
4. Use the **"Fix with AI"** button to automatically draft help for any missing gaps.

### 3. Magic AI Edit

Highlight any part of your text and click the **Magic Wand (✨)** icon:
- **Rewrite**: Instantly make your writing more professional or fluent.
- **Shorten/Expand**: Adjust the length of any section of your research.
- **Improve Tone**: Change the voice of a document automatically.

### 4. Create Presentation (PPTX Export)

Transform your research notes into a professional slide deck with one click:
1. If your document is tagged as a "presentation," you'll see the **"Download PPTX"** button.
2. productOS converts your Markdown headings and bullets into beautifully formatted PowerPoint slides.
3. Select your brand style (managed in settings) to apply consistent colors and fonts.

### 5. AI Autocomplete

As you type, productOS naturally suggests the next few words or sentences based on your project's goals and context.
- Press **Tab** to accept a suggestion.
- Continue typing to ignore it.
- This helps you write 3x faster while maintaining consistency with your previous research.

---

## Advanced File Operations

productOS supports deeper integration with external documents and automated processing for common file formats.

### 1. Document Import

You can import external documents directly into your project:
- **Supported Formats**: `.docx`, `.prd`, `.txt`.
- **Conversion**: These files are automatically converted to clean Markdown for the best AI processing experience.
- **How to Import**: 
  - Right-click on a project in the sidebar and select **"Import Document"**.
  - Or, use the **File > Import Document...** menu.

### 2. Meeting Transcript Summarization

productOS has a specialized workflow for meeting transcripts (WebVTT):
- **Specialized Import**: When you import a `.vtt` file, productOS triggers an automated AI summarization.
- **Outcome**: It generates a structured markdown report including **Title, Date, Participants, Summary, Action Items,** and **Decisions Made**.
- **Usage**: Simply select a `.vtt` file during the "Import Document" process.

### 3. Document Export

Need to share your research results in a more traditional format?
- **Supported Formats**: `.docx`, `.pdf`.
- **How to Export**:
  - Right-click a document in the sidebar and select **"Export..."**.
  - Or, use the **File > Export Document...** menu while a document is active.
  - **Note**: Exporting requires `Pandoc` to be installed on your system.

---

## Using AI Chat

The AI Chat feature is where productOS really shines. It's like ChatGPT or Claude, but integrated directly into your workspace with automatic documentation.

### Opening the Chat Panel

**Method 1: Toggle Button**
- Click the **chat icon** (💬) in the top-right corner
- The chat panel slides in from the right

**Method 2: Keyboard Shortcut**
- Press `Cmd+K` (Mac) or `Ctrl+K` (Windows/Linux)

### Selecting Your AI Provider

At the top of the chat panel, you'll see a dropdown to select your AI provider:

- **Ollama via MCP** - Local AI models
- **Claude Code** - Anthropic's coding assistant
- **Hosted API** - Claude, OpenAI, Gemini, etc.

The selected provider is saved in your global settings.

### Starting a Conversation

1. Type your question or request in the text box
2. Press **Enter** or click the **Send** button (➤)
3. AI responds in the chat panel
4. Continue the conversation naturally

**Example conversation**:
```
You: Can you help me research the top AI research tools?

AI: I'd be happy to help! Let me research the top AI research 
tools for you. Based on current market analysis, here are the 
leading tools...

You: Can you create a comparison table of their pricing?

AI: Certainly! Here's a comparison table...
```

### How Chat History is Saved

**Automatic documentation** - This is the magic:

1. Every conversation is automatically saved to your project
2. Chat transcripts are saved as Markdown files
3. Files are named with timestamps: `chat-2026-01-15.md`
4. You can review any conversation later
5. No manual copy-pasting needed!

**What gets saved**:
```markdown
# Chat Session - 2026-01-15

## User
Can you help me research the top AI research tools?

## Assistant
I'd be happy to help! Let me research the top AI research 
tools for you...

## User
Can you create a comparison table of their pricing?

## Assistant
Certainly! Here's a comparison table...
```

### Using Project Context

The AI is aware of your project:

- It knows your project goal
- It can reference your project files
- It maintains context across conversations
- It can help organize your research

**Example**:
```
You: Based on my project goal, what should I research first?

AI: Given your goal of "analyzing top 5 competitors," I 
recommend starting with...
```

### Attaching Files and Workflows

You can reference project files and workflows directly in your conversation:

**Method 1: Using @ for Files**
1. Type `@` in the chat input
2. Select a file from the list
3. The AI can now read and reference that file

**Method 2: Using # for Workflows**
1. Type `#` in the chat input
2. Select a workflow from the list
3. Press Enter to run it or ask questions about it

**Method 3: Using the Paperclip**
1. Click the **paperclip icon** (📎) in the chat input
2. Select files from your project

**Example use cases**:
- "Summarize key points from @research-notes.md"
- "Run #CompetitiveResearch for these companies..."
- "Compare @competitor-1.md and @competitor-2.md"

### Temporary Image References (Ephemeral)

You can include temporary images (such as presentation slides, UI screenshots, or diagrams) directly in Chat for immediate visual Q&A without importing them into your project workspace:

- **Three input methods**: Click the **Add Image** button in the chat composer, drag and drop image files onto the Chat panel (works in both split and chat-focused layouts), or paste directly from your clipboard (`Cmd/Ctrl+V`). Dropping files elsewhere in the app is blocked from navigating away or taking over your browser tab.
- **Limits & pre-processing**: Attach up to **4 images** per message (`PNG`, `JPEG`, `WebP`, `GIF`, max **10 MB** each). Images larger than `2048px` are resized client-side before sending.
- **Empty-text send**: You can send images without typing text—ProductOS supplies a default analysis prompt automatically.
- **Thumbnails & model indicators**: Staged images render as removable thumbnails with loading spinners while processing or queued.
  - **Confirmed non-vision models** (for example text-only Ollama models) display a **red error badge** and block sending until you switch to a vision-capable model or remove the images.
  - **Custom CLI models** show an **amber warning badge** unless you explicitly enable **Supports Images (CLI)** under **Settings → AI & Models**.
- **Privacy & cleanup**: Images are never stored in `chats/*.md` or `research_log.md` (which only record lightweight count and filename headers such as `1 attachment: slide.png`). Temporary CLI files in `.metadata/.tmp-chat/` are deleted immediately after each turn finishes, when switching or deleting projects, and on application quit/startup.

### Voice-to-Text Dictation

Instead of typing, you can dictate a message directly inside Chat:

- **Hybrid recognition**: Uses browser-native Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) by default so no audio leaves your browser to the ProductOS backend. On browsers without Web Speech support (such as Firefox), ProductOS can fall back to `MediaRecorder` upload to your configured **OpenAI**, **Google (AGY / Gemini)**, or local **Whisper CLI** fallback configured in **Settings → AI & Models**.
- **Unsupported browser guidance**: When neither Web Speech nor a configured fallback STT provider (OpenAI or AGY/Gemini) is available, the mic control clearly indicates **Unsupported** and suggests using Chrome or configuring OpenAI / AGY in Settings.
- **Edit before sending & language switcher**: Stopping dictation inserts the transcript directly into the chat input box so you can review or edit it before clicking **Send**. Dictation defaults to your browser locale and includes a compact language selector.
- **Text-only history**: Spoken audio is never saved—Chat history and the Research Log store only the final plain-text message.

### Chat Best Practices

**Be specific**:
- ❌ "Research competitors"
- ✅ "Research the top 5 AI research tools, focusing on their pricing models, key features, and target customers"

**Provide context**:
- Reference your project goal
- Mention what you've already researched
- Specify the format you want (table, bullet points, etc.)

**Iterate**:
- Start broad, then drill down
- Ask follow-up questions
- Request different formats or perspectives

**Use skills**:
- Assign relevant skills to your project
- Reference skills in your prompts: "Using the Research Assistant skill, analyze..."

---

## Project Settings

Each project has its own settings that override global settings.

### Accessing Project Settings

1. Select your project in the sidebar
2. Click the **settings icon** (⚙️) or right-click → **"Settings"**
3. The Project Settings page opens

### Available Settings

**General**:
- **Project Name** - Change the display name.
- **Project Goal** - Update your research objective.
- **Assigned Skills** - Add or remove skills.

**Features**:
- **Auto-save** - Automatically save changes (recommended: ON).
- **Encrypt Data** - Encrypt sensitive project files (optional).

**Personalization (Power User Feature)**:
This tab allows you to fine-tune how the AI behaves specifically for this project.

- **Writing Rules & Tone of Voice**: Define custom instructions for the AI.
  - *Example*: "Always use British English spelling. Maintain a formal, academic tone. Avoid using jargon."
  - *Tip*: Use this to ensure all project documents have a consistent "voice."
- **Brand Design Rules**: Define your visual identity for automated tools.
  - *Format*: You can use plain text or JSON.
  - *Usage*: These rules are used by the **Presentation Architect** skill to create on-brand slide decks.
  - *Example*:
    ```json
    {
      "colors": { "primary": "#1A73E8", "secondary": "#5F6368" },
      "typography": { "heading": "Inter", "body": "Roboto" },
      "assets": { "logo_url": "https://example.com/logo.png" }
    }
    ```
- **Project Artifact Templates**: Override the standard structure for PRDs, Roadmaps, Blogs, PR-FAQs, etc.
  - *Usage*: Select a template type (e.g., PRD or Blog) and paste your own Markdown structure.
  - *Tip*: Each project can have its own unique templates, perfect for different clients or industries.

---

## Branded Research & Presentations

productOS allows you to maintain multiple "Brand Identities" by leveraging project-level settings.

### One Project, One Brand
Because **Brand Design Rules** are set at the project level, you can manage research for different clients or internal brands simultaneously:
- **Project A (Client Alpha)**: Uses Alpha's blue/gold palette and formal tone.
- **Project B (Internal Lab)**: Uses vibrant green colors and an experimental, concise tone.

### How it affects outputs:
1. **Chat & Writing**: The AI follows your "Writing Rules" for every response.
2. **Presentations**: When you click "Download PPTX," the system injects your "Brand Design Rules" into the generator.
3. **Artifacts**: New documents follow your "Project Templates" instead of the global defaults.

---

## Best Practices

### Project Organization

**One project per topic**:
- Don't mix unrelated research in one project
- Create separate projects for different goals
- Example: Separate projects for "Q1 Competitors" and "Q2 Competitors"

**Clear goals**:
- Write specific, actionable goals
- Update goals as your research evolves
- Good goal: "Analyze top 5 competitors' pricing strategies and create recommendations"
- Poor goal: "Research stuff"

**Consistent naming**:
- Use a naming convention for projects
- Example: "YYYY-QQ - Topic" → "2026-Q1 - Competitive Analysis"
- Makes projects easy to find and sort

### File Management

**Start with README**:
- Use `README.md` as your project overview
- Include project goal, status, and key findings
- Link to other important files

**Separate concerns**:
- One file per major topic or competitor
- Don't create one giant file
- Easier to navigate and share

**Use descriptive names**:
- `competitor-analysis-acme-corp.md` ✅
- `notes.md` ❌

### Chat Usage

**Save important insights**:
- While chat is auto-saved, copy key insights to your main files
- Create summary documents from chat findings
- Don't rely solely on chat transcripts for final deliverables

**Reference previous chats**:
- Review old chat files before starting new conversations
- Avoid asking the same questions twice
- Build on previous research

**Organize chat files**:
- Chat files accumulate over time
- Consider archiving old chats to a subfolder
- Keep active research chats easily accessible

---

## Example Workflow

Let's walk through a complete example: researching a new feature.

### Scenario
You're a product manager researching whether to add a "dark mode" feature to your app.

### Step 1: Create the Project

1. Click **"+ New Project"**
2. Name: "Dark Mode Feature Research"
3. Goal: "Research dark mode implementations in competitor apps, user demand, technical feasibility, and create a PRD"
4. Assign skills: "Research Assistant", "PRD Generator"
5. Click **"Create"**

### Step 2: Initial Research

1. Open the chat panel
2. Ask: "What are the benefits of dark mode in applications?"
3. AI provides comprehensive answer
4. Ask: "Which popular apps have dark mode? How do they implement it?"
5. Continue researching

### Step 3: Document Findings

1. Create a new file: `dark-mode-research.md`
2. Copy key insights from chat
3. Organize into sections:
   - Benefits
   - User demand
   - Competitor implementations
   - Technical considerations

### Step 4: Analyze Competitors

1. Ask: "Can you create a comparison table of dark mode implementations in Slack, Discord, and Notion?"
2. AI creates the table
3. Save to `competitor-comparison.md`

### Step 5: Generate PRD

1. Ask: "Based on my research, can you create a PRD for implementing dark mode?"
2. AI generates a complete PRD
3. Save to `dark-mode-prd.md`
4. Review and refine

### Step 6: Review and Share

1. Review all files in your project
2. Update `README.md` with summary
3. Share the entire project folder with your team

**Time saved**: 3-4 hours → 45 minutes!

[See the complete use case →](use-cases/Use-Case1-Simple_research.md)

---

## What's Next?

Now that you know how to work with projects, explore:

1. **[Skills Guide](05-skills-guide.md)** - Create specialized AI agents for consistent results
2. **[Workflows Guide](06-workflows-guide.md)** - Automate multi-step research processes
3. **[Settings Guide](07-settings-guide.md)** - Customize your productOS experience

---

[← Previous: Installation Guide](03-installation.md) | [Back to Documentation Home](README.md) | [Next: Skills Guide →](05-skills-guide.md)