# ProductOS Documentation

![ProductOS UI Workspace](assets/product_os_hero.png)

Welcome to the ProductOS user documentation! This guide will help you get started and make the most of your AI-powered research workspace.

## 📚 Documentation Guide

### Getting Started

1. **[Why ProductOS?](01-why-productOS.md)** - Understand the problems ProductOS solves and how it can save you hours of work
2. **[Main Components](02-main-components.md)** - Overview of projects, skills, workflows, and other key features
3. **[Installation Guide](03-installation.md)** - Step-by-step instructions to install and configure productOS

### Core Features

4. **[Projects Guide](04-projects-guide.md)** - Create and manage research projects, organize files, and use AI Chat
5. **[Skills Guide](05-skills-guide.md)** - Create reusable AI agent templates with custom environment variables for specialized tasks
6. **[Workflows Guide](06-workflows-guide.md)** - Automate complex multi-step processes with visual workflow builder
7. **[Artifacts Guide](10-artifacts-guide.md)** - Understand persistent AI outputs and structured documentation
8. **Project Log Timeline** - Full audit trail of AI research steps, interactions, and results

### Configuration & Advanced

9. **[Settings Guide](07-settings-guide.md)** - Configure AI providers, manage API keys, and customize your experience
10. **[Usage & Cost Tracking](09-usage-cost-tracking.md)** - Optimize your AI spending with Token Saver and usage monitoring
11. **[Integrations Guide](12-integrations-guide.md)** - Connect ProductOS to external services like Telegram and WhatsApp
12. **[Data Portability Guide](08-data-portability.md)** - Migrate data, share with your team, and understand file structure
13. **[Team Context Sharing](team-context-sharing.md)** - Set up shared Markdown workspaces with GitHub, shared storage, or a hybrid model
14. **[Silent Learner Mode](13-silent-learner.md)** - Local-first background memory, OKF context layer, privacy controls, and health diagnostics

### Real-World Examples

- **[Cookbook: Practical Use Cases & Demo Playbook](11-cookbook-use-cases.md)** - End-to-end recipes with example prompts, outputs, and leverage model
- **[Demo Pack](demo-pack/README.md)** - Ready-to-run PM demo scenarios, workflow JSON, simulation outputs, and Remotion caption assets
- **[Use Case 1: Simple Research](use-cases/Use-Case1-Simple_research.md)** - Save 2-3 hours on feature research and documentation
- **[Use Case 2: Automated Workflows](use-cases/Use-Case2-Using_Workflows.md)** - Save 5-7 hours on competitive research with automation
- **[Use Case 3: MCP Integration](use-cases/Use-Case3-Using_MCP.md)** - Save 2+ hours on cross-tool validation and updates

## 🚀 Quick Start

**New to ProductOS?** Follow this path:

1. Read [Why ProductOS?](01-why-productOS.md) (2 minutes)
2. Follow the [Installation Guide](03-installation.md) (10 minutes)
3. Create your first project with the [Projects Guide](04-projects-guide.md) (5 minutes)
4. Try the AI Chat feature and use the `@` symbol to reference files in your project

**Ready for more?** Explore Skills and Workflows to automate repetitive tasks and save even more time.

## 💡 Key Concepts

- **Projects**: Organized workspaces for your research topics
- **Skills**: Reusable AI agent templates for specific tasks
- **Workflows**: Automated multi-step processes that run in parallel
- **Artifacts**: Persistent, structured product & marketing deliverables (PRDs, Roadmaps, Competitive Research, Blogs, PR-FAQs, Presentations) with subfolder organization
- **Project Log**: A chronological timeline of all research steps and AI interactions
- **Silent Learner**: Local-first background memory, OKF context layer, privacy redaction, and health diagnostics
- **MCP**: Connect to external tools like GitHub, Jira, and more
- **Smart Referencing**: Mention files with `@` in chat to give the AI context instantly
- **Ephemeral Chat Images & Voice Dictation**: Attach temporary screenshots or dictate messages via voice-to-text without storing raw media in your research project
- **Token Saver**: Smart history compaction to save up to 70% on API costs
- **Data Ownership**: All your data stored as human-readable Markdown files
- **Team Context Sharing**: Use GitHub or shared storage as the backing store for shared product context

## 📜 Project Log Timeline

The Project Log provides a comprehensive, chronological audit trail of all AI research activities within a project. It ensures transparency and allows you to track exactly how research conclusions were reached.

- **Access It**: Click the **"Project log"** button in the top toolbar while in a project.
- **Capabilities**:
  - **Timeline View**: See every command and response in order.
  - **Filter & Search**: Quickly find specific interactions or outputs.
  - **Details**: Expand entries to see complete multi-step logs.
  - **Export**: Save the entire research history as a portable Markdown file.
  - **Clear Log**: Reset the timeline to start a fresh research session.

## 🔒 Security & Privacy

Your data is yours. ProductOS stores research content locally as Markdown files, while Silent Learner keeps local-only metadata in `.metadata/memory.db`, JSONL event files, distilled memory packs, and OKF context sidecars. Privacy controls include:

- **Encrypted API keys** using AES-256-GCM encryption
- **No hosted external databases** - you control where your data lives
- **OS Keychain protection** - your operating system's credential store secures the master key
- **Ephemeral chat media** - temporary chat images are cleaned up on turn end, project switch, and app quit (with only filename counts logged), and voice dictation saves plain text only (never audio)
- **Complete portability** - easily backup, migrate, or share your work

## 🆘 Need Help?

- Check the relevant guide section above
- Review the [use cases](use-cases/) for practical examples
- Visit the [GitHub repository](https://github.com/AIResearchFactory/productOS) for issues and discussions

## 📝 About This Documentation

This documentation is designed for end users who want to leverage ProductOS for their research and automation needs. It focuses on practical usage rather than technical implementation details.

**Last Updated**: December 2026

---

**Ready to get started?** Begin with [Why ProductOS?](01-why-productOS.md) →
