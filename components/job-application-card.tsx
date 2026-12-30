"use client";

import { Column, JobApplication, JobStatus } from "@/lib/models/models.types";
import { Card, CardContent } from "./ui/card";
import { Info, ExternalLink, MoreVertical, Trash2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Button } from "./ui/button";
import { deleteJobApplication, updateJobApplication } from "@/lib/actions/job-application";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Label } from "./ui/label";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { useState } from "react";
import JobSourceSelect from "./job-source-select";
import { inferJobSource } from "@/lib/job-source";

interface JobApplicationCardProps {
  job: JobApplication;
  columns: Column[];
}

export default function JobApplicationCard({
  job,
  columns,
}: JobApplicationCardProps) {
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [isButtonDisabled, setIsButtonDisabled] = useState(false);
  const [formData, setFormData] = useState({
    company: job.company,
    position: job.position,
    location: job.location || "",
    notes: job.notes || "",
    salary: job.salary || "",
    jobUrl: job.jobUrl || "",
    source: job.source ?? inferJobSource(job.jobUrl),
    tags: job.tags?.join(", ") || "",
    description: job.description || "",
  });

  const isAppliedColumn = job.status === "applied";
  const displayAppliedDate =
    job.appliedDate ||
    (isAppliedColumn ? job.createdAt || new Date() : null);

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    setIsButtonDisabled(true);
    try {
      const result = await updateJobApplication(job._id, {
        ...formData,
        tags: formData.tags
          .split(",")
          .map((tag) => tag.trim())
          .filter((tag) => tag.length > 0),
      });
      setIsButtonDisabled(false);
      if (!result.error){
        setIsEditing(false);
      }
      setIsButtonDisabled(false);
      
    } catch (err) {
      console.error("Failed to move job application: ", err);
      setIsButtonDisabled(false);
    }
  }
  async function handleDelete() {
    
    try{
      const result = await deleteJobApplication(job._id);

      if (result.error) {
        console.error("Failed to delete job application", result.error);
      }
    } catch (err) {
        console.error("Failed to delete job application", err);
    }  
  }

  async function handleMove(newStatus: JobStatus) {
    try {
      await updateJobApplication(job._id, {
        status: newStatus,
      });
    } catch (err) {
      console.error("Failed to move job application: ", err);
    }
  }
  return (
    <>  
      <Card
        onClick={() => setIsEditing(true)}
        className="cursor-pointer transition-shadow hover:shadow-lg bg-white group shadow-sm"
      >
        <CardContent className="px-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold text-sm mb-1 truncate">{job.position}</h3>
              <p className="text-xs text-muted-foreground mb-2">
                {job.company}
              </p>
              {job.description && (
                <p className="text-xs text-muted-foreground mb-2 line-clamp-2 wrap-break-word">
                  {job.description}
                </p>
              )}
              {job.tags && job.tags.length > 0 && (
                <div className="flex flex-wrap gap-1 mb-2">
                  {job.tags.map((tag, key) => (
                    <span
                      key={key}
                      className="px-2 py-0.5 text-xs rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {displayAppliedDate && (
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-2 mb-1">
                  <span>
                    Applied on{" "}
                    {new Date(displayAppliedDate).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </span>
                </div>
              )}

              {job.jobUrl && (
                <a
                  href={job.jobUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open job listing"
                  aria-label="Open job listing"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center justify-center rounded-md p-1.5 -ml-1.5 mt-1 text-primary/80 transition-colors hover:bg-primary/10 hover:text-primary"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
            <div className="flex items-start gap-1">
              <DropdownMenu>
                <DropdownMenuTrigger
                  onClick={(event) => event.stopPropagation()}
                  render={
                    <Button variant="ghost" size="icon" className="h-6 w-6">
                      <MoreVertical className="h-4 w-4" />
                    </Button>
                  }
                />
                <DropdownMenuContent
                  align="end"
                  onClick={(event) => event.stopPropagation()}
                >
                  <DropdownMenuItem
                    className="text-xs"
                    onClick={() => setIsEditing(true)}
                  >
                    <Info className="mr-2 h-4 w-4" />
                    Info
                  </DropdownMenuItem>
                  {columns.length > 1 && (
                    <>
                      {columns
                        .filter((c) => c.status !== job.status)
                        .map((column, key) => (
                          <DropdownMenuItem
                            key={key}
                            className="text-[0.7rem]"
                            onClick={() => handleMove(column.status)}
                          >
                            Move to {column.name}
                          </DropdownMenuItem>
                        ))}
                    </>
                  )}

                  <DropdownMenuItem className="text-destructive text-xs" onClick={(() => handleDelete())}>
                    <Trash2 />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </CardContent>
      </Card>
      <Dialog open={isEditing} onOpenChange={setIsEditing}>
        <DialogContent className="max-h-9/10 lg:max-h-screen overflow-y-auto overflow-x-hidden">
          <DialogHeader>
            <DialogTitle>Job Application Info</DialogTitle>
            <DialogDescription>View the job application</DialogDescription>
          </DialogHeader>
          <form className="min-w-0 space-y-4" onSubmit={handleUpdate}>
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="company">Company *</Label>
                  <Input
                    id="company"
                    required
                    value={formData.company}
                    onChange={(e) =>
                      setFormData({ ...formData, company: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="position">Position *</Label>
                  <Input
                    id="position"
                    required
                    value={formData.position}
                    onChange={(e) =>
                      setFormData({ ...formData, position: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="location">Location</Label>
                  <Input
                    id="location"
                    value={formData.location}
                    onChange={(e) =>
                      setFormData({ ...formData, location: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="salary">Salary</Label>
                  <Input
                    id="salary"
                    placeholder="e.g., $100k - $150k"
                    value={formData.salary}
                    onChange={(e) =>
                      setFormData({ ...formData, salary: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="jobUrl">Job URL</Label>
                <Input
                  id="jobUrl"
                  placeholder="https://..."
                  value={formData.jobUrl}
                  onChange={(e) => {
                    const jobUrl = e.target.value;
                    setFormData({
                      ...formData,
                      jobUrl,
                      source: inferJobSource(jobUrl),
                    });
                  }}
                />
              </div>
              <JobSourceSelect
                id="source"
                value={formData.source}
                onChange={(source) => setFormData({ ...formData, source })}
              />
              <div className="space-y-2">
                <Label htmlFor="tags">Tags (comma-seperated)</Label>
                <Input
                  id="tags"
                  placeholder="React, Tailwind, High Pay"
                  value={formData.tags}
                  onChange={(e) =>
                    setFormData({ ...formData, tags: e.target.value })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="description">Description</Label>
                <Textarea
                  id="description"
                  rows={3}
                  placeholder="Brief description of the role..."
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  className="field-sizing-fixed min-w-0 w-full max-h-30 min-h-24 overflow-y-auto overflow-x-hidden resize-y wrap-anywhere whitespace-pre-wrap rounded-xl border px-4 py-3"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="notes">Notes</Label>
                <Textarea
                  id="notes"
                  rows={4}
                  value={formData.notes}
                  onChange={(e) =>
                    setFormData({ ...formData, notes: e.target.value })
                  }
                  className="field-sizing-fixed min-w-0 w-full max-h-30 min-h-24 overflow-y-auto overflow-x-hidden resize-y wrap-anywhere whitespace-pre-wrap rounded-xl border px-4 py-3"
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsEditing(false)}
              >
                Cancel
              </Button>
            <Button disabled={isButtonDisabled} className={`${isButtonDisabled ? "bg-[#f76382]/50" : "bg-[#f76382]"}`} type="submit">Save Changes</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
