package main

import "slices"

// Only an explicit edit of a workflow result inherits its production choices.
// An implicit last preview (e.g. a scheduled prompt) is never a revision.
func (q mediaAction) revisesWorkflow(parent mediaItem) bool {
	return !q.Fresh && !q.scheduled && q.Workflow == nil &&
		q.ParentID != "" && q.ParentID == parent.ID && parent.Status == "complete" && parent.WorkflowID != "" &&
		(parent.Kind == "video" || parent.Kind == "text") && (q.Kind == "auto" || q.Kind == parent.Kind)
}

// Each new version records the exact inventory offered to its planner. This
// differs from SourceIDs, which lists only files used in the final render.
// For older results prefer a pinned template, then rendered sources only.
// A known empty inventory must remain empty even if files were added later.
func (x mediaItem) workflowSources(templates []creativeWorkflow) []string {
	if x.WorkflowSources != nil {
		return x.WorkflowSources
	}
	for _, w := range templates {
		if w.ID == x.WorkflowID && len(w.SourceIDs) > 0 {
			return w.SourceIDs
		}
	}
	return append([]string{}, x.SourceIDs...)
}

// Reconstruct only the outputs of a completed version. This still works
// after deleting a template. Never carry a channel, grant, upload request,
// handoff, or original instructions into the next task.
func (x mediaItem) revisionOutputs() *creativeWorkflow {
	outputs := &creativeWorkflow{ID: x.WorkflowID, Name: x.WorkflowName, Kind: x.Kind, Cover: x.Kind == "video" && x.Plan.CoverText != ""}
	for _, destination := range []string{"instagram", "linkedin"} {
		if x.Plan.Drafts[destination] != "" {
			outputs.Destinations = append(outputs.Destinations, destination)
		}
	}
	return outputs
}

func (x *mediaItem) inheritResearch(parent mediaItem) {
	x.Research = parent.Research
	x.Evidence = slices.Clone(parent.Evidence)
}
